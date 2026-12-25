// An in-process S3 server for tests. It speaks the subset of S3 that
// `S3ObjectStorage` and the clients use: path-style PUT, GET, HEAD and DELETE,
// multipart uploads with `ListParts`, and `x-amz-checksum-sha256`. Unlike a
// stub it verifies SigV4 signatures (presigned URLs and Authorization
// headers), so tests prove that a URL is scoped to one key and one method and
// that it expires. It follows the behaviour of versitygw and S3 where tests
// depend on it, such as the 5 MiB minimum for parts and quoted ETags.
import type { Clock } from "@jetlag/time";
import { AwsClient } from "aws4fetch";
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import type { S3Config } from "./s3.ts";

const MIN_PART_BYTES = 5 * 1024 * 1024;

interface StoredObject {
  bytes: Uint8Array;
  etag: string;
}

interface Upload {
  key: string;
  parts: Map<number, { bytes: Uint8Array; etag: string }>;
}

export interface FakeS3Request {
  method: string;
  key: string;
  /** `ListParts`, `UploadPart`, `PutObject` and so on. */
  operation: string;
}

const md5 = (bytes: Uint8Array) =>
  createHash("md5").update(bytes).digest("hex");

const xmlResponse = (xml: string, status = 200) =>
  new Response(`<?xml version="1.0" encoding="UTF-8"?>${xml}`, {
    status,
    headers: { "content-type": "application/xml" },
  });

const errorResponse = (status: number, code: string, message = code) =>
  xmlResponse(
    `<Error><Code>${code}</Code><Message>${message}</Message></Error>`,
    status,
  );

function base64Sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("base64");
}

export class FakeS3Server {
  readonly config: S3Config;
  readonly objects = new Map<string, StoredObject>();
  readonly uploads = new Map<string, Upload>();
  readonly requests: FakeS3Request[] = [];
  readonly #server: Deno.HttpServer;
  readonly #clock: Clock;
  readonly #aws: AwsClient;
  #uploadCounter = 0;

  private constructor(
    config: Omit<S3Config, "endpoint">,
    clock: Clock,
  ) {
    this.#clock = clock;
    this.#aws = new AwsClient({
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
      region: config.region,
      service: "s3",
      retries: 0,
    });
    this.#server = Deno.serve(
      { hostname: "127.0.0.1", port: 0, onListen: () => {} },
      (request) => this.#handle(request),
    );
    this.config = {
      ...config,
      endpoint: `http://127.0.0.1:${(this.#server.addr as Deno.NetAddr).port}`,
    };
  }

  static start(
    clock: Clock,
    config: Omit<S3Config, "endpoint"> = {
      bucket: "media",
      region: "us-east-1",
      accessKeyId: "test-access",
      secretAccessKey: "test-secret",
    },
  ): FakeS3Server {
    return new FakeS3Server(config, clock);
  }

  async close(): Promise<void> {
    await this.#server.shutdown();
  }

  /** Puts an object without going through HTTP. */
  put(key: string, bytes: Uint8Array): void {
    this.objects.set(key, { bytes: bytes.slice(), etag: md5(bytes) });
  }

  /** Checks the signature and expiry. Returns an error response if they fail. */
  async #authorize(request: Request, url: URL): Promise<Response | null> {
    const denied = (message: string) =>
      errorResponse(403, "AccessDenied", message);
    const { accessKeyId, region } = this.config;
    const headerOf = (names: readonly string[]) => {
      const headers: Record<string, string> = {};
      for (const name of names) {
        if (name === "host") continue;
        const value = request.headers.get(name);
        if (value !== null) headers[name] = value;
      }
      return headers;
    };

    const query = url.searchParams;
    if (query.has("X-Amz-Signature")) {
      const datetime = query.get("X-Amz-Date") ?? "";
      const credential = query.get("X-Amz-Credential") ?? "";
      if (
        query.get("X-Amz-Algorithm") !== "AWS4-HMAC-SHA256" ||
        !credential.startsWith(`${accessKeyId}/`) ||
        !credential.includes(`/${region}/s3/`)
      ) {
        return denied("bad credential");
      }
      const signed = (query.get("X-Amz-SignedHeaders") ?? "").split(";");
      const stripped = new URL(url);
      stripped.searchParams.delete("X-Amz-Signature");
      const expected = await this.#aws.sign(stripped, {
        method: request.method,
        headers: headerOf(signed),
        aws: { signQuery: true, datetime },
      });
      if (
        new URL(expected.url).searchParams.get("X-Amz-Signature") !==
          query.get("X-Amz-Signature")
      ) {
        return errorResponse(403, "SignatureDoesNotMatch");
      }
      const issued = Temporal.Instant.from(
        `${datetime.slice(0, 4)}-${datetime.slice(4, 6)}-${
          datetime.slice(6, 8)
        }T${datetime.slice(9, 11)}:${datetime.slice(11, 13)}:${
          datetime.slice(13, 15)
        }Z`,
      );
      const lifetime = Number(query.get("X-Amz-Expires"));
      if (
        Temporal.Instant.compare(
          this.#clock.now(),
          issued.add({ seconds: lifetime }),
        ) > 0
      ) {
        return denied("Request has expired");
      }
      return null;
    }

    const authorization = request.headers.get("authorization") ?? "";
    const match =
      /^AWS4-HMAC-SHA256 Credential=([^,]+), SignedHeaders=([^,]+), Signature=([0-9a-f]+)$/
        .exec(authorization);
    if (!match || !match[1]?.startsWith(`${accessKeyId}/`)) {
      return denied("missing or bad authorization");
    }
    const datetime = request.headers.get("x-amz-date") ?? "";
    const expected = await this.#aws.sign(url, {
      method: request.method,
      headers: headerOf(match[2]!.split(";")),
      aws: { datetime },
    });
    const expectedSignature = /Signature=([0-9a-f]+)$/.exec(
      expected.headers.get("authorization") ?? "",
    )?.[1];
    return expectedSignature === match[3]
      ? null
      : errorResponse(403, "SignatureDoesNotMatch");
  }

  async #handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const denied = await this.#authorize(request, url);
    if (denied) return denied;

    const segments = url.pathname.split("/").slice(1).map(decodeURIComponent);
    if (segments[0] !== this.config.bucket) {
      return errorResponse(404, "NoSuchBucket");
    }
    const key = segments.slice(1).join("/");
    const query = url.searchParams;
    const uploadId = query.get("uploadId");
    const log = (operation: string) =>
      this.requests.push({ method: request.method, key, operation });

    switch (request.method) {
      case "POST":
        if (query.has("uploads")) {
          log("CreateMultipartUpload");
          const id = `upload-${++this.#uploadCounter}`;
          this.uploads.set(id, { key, parts: new Map() });
          return xmlResponse(
            `<InitiateMultipartUploadResult><Bucket>${this.config.bucket}</Bucket><Key>${key}</Key><UploadId>${id}</UploadId></InitiateMultipartUploadResult>`,
          );
        }
        if (uploadId !== null) {
          log("CompleteMultipartUpload");
          return await this.#complete(request, key, uploadId);
        }
        break;
      case "PUT": {
        const bytes = new Uint8Array(await request.arrayBuffer());
        const checksum = request.headers.get("x-amz-checksum-sha256");
        if (checksum !== null && checksum !== base64Sha256(bytes)) {
          return errorResponse(
            400,
            "BadDigest",
            "The SHA256 you specified did not match the calculated checksum.",
          );
        }
        const declared = request.headers.get("x-amz-content-sha256");
        if (
          declared !== null && /^[0-9a-f]{64}$/.test(declared) &&
          declared !== createHash("sha256").update(bytes).digest("hex")
        ) {
          return errorResponse(
            400,
            "XAmzContentSHA256Mismatch",
            "The provided x-amz-content-sha256 header does not match what was computed.",
          );
        }
        if (uploadId !== null && query.has("partNumber")) {
          log("UploadPart");
          const upload = this.uploads.get(uploadId);
          if (!upload || upload.key !== key) {
            return errorResponse(404, "NoSuchUpload");
          }
          const etag = md5(bytes);
          upload.parts.set(Number(query.get("partNumber")), { bytes, etag });
          return new Response(null, { headers: { etag: `"${etag}"` } });
        }
        log("PutObject");
        const etag = md5(bytes);
        this.objects.set(key, { bytes, etag });
        return new Response(null, { headers: { etag: `"${etag}"` } });
      }
      case "GET":
        if (uploadId !== null) {
          log("ListParts");
          return this.#listParts(key, uploadId, query);
        }
        if (query.get("list-type") === "2") {
          log("ListObjectsV2");
          return this.#listObjects(query.get("prefix") ?? "");
        }
        log("GetObject");
        return this.#get(key, false, request.headers.get("range"));
      case "HEAD":
        log("HeadObject");
        return this.#get(key, true);
      case "DELETE":
        if (uploadId !== null) {
          log("AbortMultipartUpload");
          return this.uploads.delete(uploadId)
            ? new Response(null, { status: 204 })
            : errorResponse(404, "NoSuchUpload");
        }
        log("DeleteObject");
        this.objects.delete(key);
        return new Response(null, { status: 204 });
    }
    return errorResponse(405, "MethodNotAllowed");
  }

  #get(key: string, head: boolean, range: string | null = null): Response {
    const object = this.objects.get(key);
    if (!object) {
      return head
        ? new Response(null, { status: 404 })
        : errorResponse(404, "NoSuchKey");
    }
    const part = /^bytes=(\d+)-(\d+)$/.exec(range ?? "");
    const bytes = part === null
      ? object.bytes
      : object.bytes.slice(Number(part[1]), Number(part[2]) + 1);
    return new Response(head ? null : bytes as BodyInit, {
      status: part === null ? 200 : 206,
      headers: {
        "content-length": String(bytes.byteLength),
        etag: `"${object.etag}"`,
      },
    });
  }

  #listObjects(prefix: string): Response {
    const keys = [...this.objects.keys()].filter((k) => k.startsWith(prefix))
      .sort();
    const items = keys.map((k) =>
      `<Contents><Key>${k}</Key><Size>${
        this.objects.get(k)!.bytes.byteLength
      }</Size></Contents>`
    ).join("");
    return xmlResponse(
      `<ListBucketResult><IsTruncated>false</IsTruncated>${items}</ListBucketResult>`,
    );
  }

  #listParts(key: string, uploadId: string, query: URLSearchParams): Response {
    const upload = this.uploads.get(uploadId);
    if (!upload || upload.key !== key) {
      return errorResponse(404, "NoSuchUpload");
    }
    const marker = Number(query.get("part-number-marker") ?? 0);
    const max = Number(query.get("max-parts") ?? 1000);
    const all = [...upload.parts].filter(([n]) => n > marker)
      .sort(([a], [b]) => a - b);
    const page = all.slice(0, max);
    const truncated = all.length > page.length;
    const body = page.map(([n, p]) =>
      `<Part><PartNumber>${n}</PartNumber><ETag>&#34;${p.etag}&#34;</ETag><Size>${p.bytes.byteLength}</Size></Part>`
    ).join("");
    const next = truncated
      ? `<NextPartNumberMarker>${page.at(-1)![0]}</NextPartNumberMarker>`
      : "";
    return xmlResponse(
      `<ListPartsResult><Bucket>${this.config.bucket}</Bucket><Key>${key}</Key><UploadId>${uploadId}</UploadId><IsTruncated>${truncated}</IsTruncated>${next}${body}</ListPartsResult>`,
    );
  }

  async #complete(
    request: Request,
    key: string,
    uploadId: string,
  ): Promise<Response> {
    const upload = this.uploads.get(uploadId);
    if (!upload || upload.key !== key) {
      return errorResponse(404, "NoSuchUpload");
    }
    const xml = await request.text();
    const listed = [...xml.matchAll(
      /<Part>.*?<PartNumber>(\d+)<\/PartNumber>.*?<ETag>(.*?)<\/ETag>.*?<\/Part>/gs,
    )].map((m) => ({
      n: Number(m[1]),
      etag: m[2]!.replaceAll(/&#34;|&quot;|"/g, ""),
    }));
    if (listed.length === 0) return errorResponse(400, "MalformedXML");
    const chunks: Uint8Array[] = [];
    let last = 0;
    for (const [i, part] of listed.entries()) {
      const stored = upload.parts.get(part.n);
      if (part.n <= last) return errorResponse(400, "InvalidPartOrder");
      last = part.n;
      if (!stored || stored.etag !== part.etag) {
        return errorResponse(400, "InvalidPart");
      }
      if (i < listed.length - 1 && stored.bytes.byteLength < MIN_PART_BYTES) {
        return errorResponse(400, "EntityTooSmall");
      }
      chunks.push(stored.bytes);
    }
    const bytes = new Uint8Array(chunks.reduce((n, c) => n + c.byteLength, 0));
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    const etag = `${
      md5(
        new Uint8Array(
          listed.flatMap((p) => [...Buffer.from(p.etag, "hex")]),
        ),
      )
    }-${listed.length}`;
    this.objects.set(key, { bytes, etag });
    this.uploads.delete(uploadId);
    return xmlResponse(
      `<CompleteMultipartUploadResult><Key>${key}</Key><ETag>&#34;${etag}&#34;</ETag></CompleteMultipartUploadResult>`,
    );
  }
}
