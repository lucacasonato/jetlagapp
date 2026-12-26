// S3-compatible object storage with presigned URLs and multipart uploads
// (05 §3.4). The API signs URLs and clients upload straight to the bucket, so
// file bytes never pass through the API. The only bytes the API reads are
// those it hashes in `sha256()`.
//
// The local stack uses versitygw and production uses Railway Buckets. Both
// speak path-style SigV4 over HTTPS.
import type { Clock } from "@jetlag/time";
import { AwsClient } from "aws4fetch";
import { createHash } from "node:crypto";

export interface S3Config {
  /** `https://host[:port]` without the bucket. Clients use the same URL. */
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  /**
   * `path` puts the bucket in the path (`host/bucket/key`, the local stack).
   * `virtual` puts it in the host name (`bucket.host/key`, Railway Buckets).
   * Default `path`.
   */
  addressing?: "path" | "virtual";
  /** PEM of the CA that signed the endpoint's certificate (local stack only). */
  caCert?: string;
}

/** A request the client sends as is. */
export interface PresignedUrl {
  url: string;
  /** Headers the client must send, because the signature covers them. */
  headers: Record<string, string>;
  expiresAt: Temporal.Instant;
}

export interface ObjectInfo {
  size: number;
  etag: string;
}

export interface UploadedPart {
  n: number;
  /** Without quotes. */
  etag: string;
  size: number;
}

export interface ObjectStorage {
  /**
   * PUT for one object. With `sha256`, the signature covers the checksum
   * header and the bucket refuses a body with another hash.
   */
  presignPut(
    key: string,
    options: { expires: Temporal.Duration; sha256?: string },
  ): Promise<PresignedUrl>;
  /**
   * GET for one object. With `signedAt` the signature is dated then instead
   * of now, so every call in the same period gives the same URL and caches
   * can share it. `expires` counts from `signedAt`.
   */
  presignGet(
    key: string,
    options: { expires: Temporal.Duration; signedAt?: Temporal.Instant },
  ): Promise<PresignedUrl>;
  presignPart(
    key: string,
    uploadId: string,
    n: number,
    options: { expires: Temporal.Duration },
  ): Promise<PresignedUrl>;
  createMultipartUpload(key: string): Promise<string>;
  /** All parts uploaded so far, in part order. */
  listParts(key: string, uploadId: string): Promise<UploadedPart[]>;
  completeMultipartUpload(
    key: string,
    uploadId: string,
    parts: readonly { n: number; etag: string }[],
  ): Promise<void>;
  abortMultipartUpload(key: string, uploadId: string): Promise<void>;
  head(key: string): Promise<ObjectInfo | null>;
  /** Reads the object as a stream and hashes it. `null` if it doesn't exist. */
  sha256(key: string): Promise<{ size: number; sha256: string } | null>;
  delete(key: string): Promise<void>;
  /**
   * The object as a stream. `null` if it doesn't exist. With `range`, only
   * those bytes (`size` is then the length of the part).
   */
  get(
    key: string,
    range?: { offset: number; length: number },
  ): Promise<
    {
      size: number;
      body: ReadableStream<Uint8Array>;
      contentType: string | null;
    } | null
  >;
  /** The keys that start with `prefix`, in key order, with their sizes. */
  list(prefix: string): Promise<{ key: string; size: number }[]>;
  /**
   * Writes one object from memory. The request carries the hash of the bytes,
   * so the bucket refuses a body that was damaged on the way.
   */
  put(
    key: string,
    body: Uint8Array,
    options: { contentType: string },
  ): Promise<void>;
}

/** The bucket answered with an error status. Carries no URLs or bodies. */
export class ObjectStorageError extends Error {
  readonly code = "storage.request_failed";
  readonly operation: string;
  readonly status: number;
  /** The S3 error code, such as `NoSuchUpload`. */
  readonly s3Code: string | undefined;

  constructor(operation: string, status: number, s3Code?: string) {
    super(`${operation} failed: ${status} ${s3Code ?? ""}`.trim());
    this.name = "ObjectStorageError";
    this.operation = operation;
    this.status = status;
    this.s3Code = s3Code;
  }
}

const MAX_PRESIGN_SECONDS = 7 * 24 * 3600;

export function hexToBase64(hex: string): string {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return btoa(String.fromCharCode(...bytes));
}

function xmlUnescape(text: string): string {
  return text.replaceAll("&#34;", '"').replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'").replaceAll("&apos;", "'")
    .replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
}

/** An ETag as a bare string: no quotes, no XML escapes. */
export function bareEtag(etag: string): string {
  return xmlUnescape(etag).replaceAll('"', "");
}

function tag(xml: string, name: string): string | undefined {
  const match = new RegExp(`<${name}>(.*?)</${name}>`, "s").exec(xml);
  return match?.[1] === undefined ? undefined : xmlUnescape(match[1]);
}

/** `20261223T180251Z`, the form SigV4 uses. */
function amzDate(instant: Temporal.Instant): string {
  return instant.toString({ fractionalSecondDigits: 0 }).replaceAll(
    /[-:]/g,
    "",
  );
}

export class S3ObjectStorage implements ObjectStorage {
  readonly #config: S3Config;
  readonly #aws: AwsClient;
  readonly #clock: Clock;
  readonly #http: Deno.HttpClient | undefined;

  constructor(config: S3Config, clock: Clock) {
    this.#config = { ...config, endpoint: config.endpoint.replace(/\/+$/, "") };
    this.#clock = clock;
    this.#aws = new AwsClient({
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
      region: config.region,
      service: "s3",
      retries: 0,
    });
    this.#http = config.caCert
      ? Deno.createHttpClient({ caCerts: [config.caCert] })
      : undefined;
  }

  close(): void {
    this.#http?.close();
  }

  #url(key: string, query: Record<string, string> = {}): URL {
    const parts = key.split("/").map(encodeURIComponent);
    let url: URL;
    if (this.#config.addressing === "virtual") {
      const base = new URL(this.#config.endpoint);
      base.hostname = `${this.#config.bucket}.${base.hostname}`;
      url = new URL(`${base.origin}/${parts.join("/")}`);
    } else {
      url = new URL(
        `${this.#config.endpoint}/${
          [encodeURIComponent(this.#config.bucket), ...parts].join("/")
        }`,
      );
    }
    for (const [name, value] of Object.entries(query)) {
      url.searchParams.set(name, value);
    }
    return url;
  }

  #now(): Temporal.Instant {
    return this.#clock.now().round({
      smallestUnit: "second",
      roundingMode: "floor",
    });
  }

  async #presign(
    method: string,
    key: string,
    query: Record<string, string>,
    expires: Temporal.Duration,
    headers: Record<string, string> = {},
    signedAt?: Temporal.Instant,
  ): Promise<PresignedUrl> {
    const now = signedAt?.round({
      smallestUnit: "second",
      roundingMode: "floor",
    }) ?? this.#now();
    const seconds = Math.min(
      MAX_PRESIGN_SECONDS,
      Math.max(1, Math.round(expires.total({ unit: "seconds" }))),
    );
    const url = this.#url(key, { ...query, "X-Amz-Expires": String(seconds) });
    const signed = await this.#aws.sign(url, {
      method,
      headers,
      aws: { signQuery: true, datetime: amzDate(now) },
    });
    return {
      url: signed.url,
      headers,
      expiresAt: now.add({ seconds }),
    };
  }

  presignPut(
    key: string,
    options: { expires: Temporal.Duration; sha256?: string },
  ): Promise<PresignedUrl> {
    return this.#presign(
      "PUT",
      key,
      {},
      options.expires,
      options.sha256 === undefined
        ? {}
        : { "x-amz-checksum-sha256": hexToBase64(options.sha256) },
    );
  }

  presignGet(
    key: string,
    options: { expires: Temporal.Duration; signedAt?: Temporal.Instant },
  ): Promise<PresignedUrl> {
    return this.#presign("GET", key, {}, options.expires, {}, options.signedAt);
  }

  presignPart(
    key: string,
    uploadId: string,
    n: number,
    options: { expires: Temporal.Duration },
  ): Promise<PresignedUrl> {
    return this.#presign(
      "PUT",
      key,
      { partNumber: String(n), uploadId },
      options.expires,
    );
  }

  /** A request signed with the Authorization header. */
  async #signed(
    operation: string,
    method: string,
    key: string,
    query: Record<string, string> = {},
    body?: string,
    headers: Record<string, string> = {},
  ): Promise<Response> {
    const request = await this.#aws.sign(this.#url(key, query), {
      method,
      ...(body === undefined ? { headers } : {
        body,
        headers: { "content-type": "application/xml", ...headers },
      }),
      aws: { datetime: amzDate(this.#now()) },
    });
    try {
      return await fetch(request, { client: this.#http } as RequestInit);
    } catch {
      // The cause can hold the URL, so it is not passed on.
      throw new ObjectStorageError(operation, 0, "NetworkError");
    }
  }

  async #fail(operation: string, response: Response): Promise<never> {
    const text = await response.text().catch(() => "");
    throw new ObjectStorageError(operation, response.status, tag(text, "Code"));
  }

  async createMultipartUpload(key: string): Promise<string> {
    const response = await this.#signed(
      "CreateMultipartUpload",
      "POST",
      key,
      { uploads: "" },
    );
    if (!response.ok) {
      return await this.#fail("CreateMultipartUpload", response);
    }
    const uploadId = tag(await response.text(), "UploadId");
    if (uploadId === undefined) {
      throw new ObjectStorageError("CreateMultipartUpload", 200, "NoUploadId");
    }
    return uploadId;
  }

  async listParts(key: string, uploadId: string): Promise<UploadedPart[]> {
    const parts: UploadedPart[] = [];
    let marker = "0";
    for (;;) {
      const response = await this.#signed("ListParts", "GET", key, {
        uploadId,
        "max-parts": "1000",
        "part-number-marker": marker,
      });
      if (!response.ok) return await this.#fail("ListParts", response);
      const xml = await response.text();
      for (const match of xml.matchAll(/<Part>(.*?)<\/Part>/gs)) {
        const part = match[1]!;
        parts.push({
          n: Number(tag(part, "PartNumber")),
          etag: bareEtag(tag(part, "ETag") ?? ""),
          size: Number(tag(part, "Size")),
        });
      }
      const next = tag(xml, "NextPartNumberMarker");
      if (tag(xml, "IsTruncated") !== "true" || next === undefined) break;
      marker = next;
    }
    return parts.sort((a, b) => a.n - b.n);
  }

  async completeMultipartUpload(
    key: string,
    uploadId: string,
    parts: readonly { n: number; etag: string }[],
  ): Promise<void> {
    const xml = "<CompleteMultipartUpload>" +
      parts.map((p) =>
        `<Part><PartNumber>${p.n}</PartNumber><ETag>"${
          bareEtag(p.etag)
        }"</ETag></Part>`
      ).join("") + "</CompleteMultipartUpload>";
    const response = await this.#signed(
      "CompleteMultipartUpload",
      "POST",
      key,
      { uploadId },
      xml,
    );
    if (!response.ok) {
      return await this.#fail("CompleteMultipartUpload", response);
    }
    // S3 may answer 200 and put the error in the body.
    const text = await response.text();
    if (text.includes("<Error>")) {
      throw new ObjectStorageError(
        "CompleteMultipartUpload",
        200,
        tag(text, "Code"),
      );
    }
  }

  async abortMultipartUpload(key: string, uploadId: string): Promise<void> {
    const response = await this.#signed(
      "AbortMultipartUpload",
      "DELETE",
      key,
      { uploadId },
    );
    // The upload is gone already: that is what the caller wanted.
    if (response.status === 404) return void await response.body?.cancel();
    if (!response.ok) return await this.#fail("AbortMultipartUpload", response);
    await response.body?.cancel();
  }

  async head(key: string): Promise<ObjectInfo | null> {
    const response = await this.#signed("HeadObject", "HEAD", key);
    await response.body?.cancel();
    if (response.status === 404) return null;
    if (!response.ok) {
      throw new ObjectStorageError("HeadObject", response.status);
    }
    return {
      size: Number(response.headers.get("content-length")),
      etag: bareEtag(response.headers.get("etag") ?? ""),
    };
  }

  async sha256(key: string): Promise<{ size: number; sha256: string } | null> {
    const response = await this.#signed("GetObject", "GET", key);
    if (response.status === 404) {
      await response.body?.cancel();
      return null;
    }
    if (!response.ok) return await this.#fail("GetObject", response);
    const hash = createHash("sha256");
    let size = 0;
    if (response.body) {
      for await (const chunk of response.body) {
        hash.update(chunk);
        size += chunk.byteLength;
      }
    }
    return { size, sha256: hash.digest("hex") };
  }

  async delete(key: string): Promise<void> {
    const response = await this.#signed("DeleteObject", "DELETE", key);
    if (!response.ok && response.status !== 404) {
      return await this.#fail("DeleteObject", response);
    }
    await response.body?.cancel();
  }

  async get(
    key: string,
    range?: { offset: number; length: number },
  ): Promise<
    {
      size: number;
      body: ReadableStream<Uint8Array>;
      contentType: string | null;
    } | null
  > {
    const response = await this.#signed(
      "GetObject",
      "GET",
      key,
      {},
      undefined,
      range === undefined ? {} : {
        range: `bytes=${range.offset}-${range.offset + range.length - 1}`,
      },
    );
    if (response.status === 404) {
      await response.body?.cancel();
      return null;
    }
    if (!response.ok) return await this.#fail("GetObject", response);
    return {
      size: Number(response.headers.get("content-length")),
      body: response.body ?? new Blob([]).stream(),
      contentType: response.headers.get("content-type"),
    };
  }

  async list(prefix: string): Promise<{ key: string; size: number }[]> {
    const out: { key: string; size: number }[] = [];
    let token: string | undefined;
    do {
      const response = await this.#signed("ListObjectsV2", "GET", "", {
        "list-type": "2",
        prefix,
        ...(token === undefined ? {} : { "continuation-token": token }),
      });
      if (!response.ok) return await this.#fail("ListObjectsV2", response);
      const xml = await response.text();
      for (const match of xml.matchAll(/<Contents>(.*?)<\/Contents>/gs)) {
        const key = tag(match[1]!, "Key");
        if (key !== undefined) {
          out.push({ key, size: Number(tag(match[1]!, "Size") ?? 0) });
        }
      }
      token = tag(xml, "IsTruncated") === "true"
        ? tag(xml, "NextContinuationToken")
        : undefined;
    } while (token !== undefined);
    return out;
  }

  async put(
    key: string,
    body: Uint8Array,
    options: { contentType: string },
  ): Promise<void> {
    const request = await this.#aws.sign(this.#url(key), {
      method: "PUT",
      body: body as BodyInit,
      headers: {
        "content-type": options.contentType,
        "x-amz-content-sha256": createHash("sha256").update(body).digest("hex"),
      },
      aws: { datetime: amzDate(this.#now()) },
    });
    let response: Response;
    try {
      response = await fetch(request, { client: this.#http } as RequestInit);
    } catch {
      // The cause can hold the URL, so it is not passed on.
      throw new ObjectStorageError("PutObject", 0, "NetworkError");
    }
    if (!response.ok) return await this.#fail("PutObject", response);
    await response.body?.cancel();
  }
}
