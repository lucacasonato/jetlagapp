import { AwsClient } from "aws4fetch";
import { writeBody } from "./sources.ts";

export interface ObjectInfo {
  key: string;
  size: number;
}

/** The part of S3 that the pipeline uses. Keys are relative to the bucket. */
export interface ObjectStore {
  head(key: string): Promise<ObjectInfo | null>;
  /** For small objects (manifests, sidecars). */
  get(key: string): Promise<Uint8Array | null>;
  /** Streams the object to `path`. Returns false if the key doesn't exist. */
  downloadTo(key: string, path: string): Promise<boolean>;
  putBytes(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  /** Uploads the file; large files in parts. */
  putFile(key: string, path: string, contentType: string): Promise<void>;
  list(prefix: string): Promise<ObjectInfo[]>;
  /** Removes the object; a missing one is no error. */
  delete(key: string): Promise<void>;
}

export class StoreError extends Error {
  readonly status: number | undefined;
  constructor(message: string, status?: number) {
    super(message);
    this.name = "StoreError";
    this.status = status;
  }
}

export class MemoryStore implements ObjectStore {
  readonly objects = new Map<string, Uint8Array>();
  /** Keys written by `putBytes` and `putFile`, in order. For tests. */
  readonly writes: string[] = [];

  head(key: string): Promise<ObjectInfo | null> {
    const bytes = this.objects.get(key);
    return Promise.resolve(bytes ? { key, size: bytes.byteLength } : null);
  }

  get(key: string): Promise<Uint8Array | null> {
    return Promise.resolve(this.objects.get(key)?.slice() ?? null);
  }

  async downloadTo(key: string, path: string): Promise<boolean> {
    const bytes = this.objects.get(key);
    if (!bytes) return false;
    await Deno.writeFile(path, bytes);
    return true;
  }

  putBytes(key: string, bytes: Uint8Array): Promise<void> {
    this.objects.set(key, bytes.slice());
    this.writes.push(key);
    return Promise.resolve();
  }

  async putFile(key: string, path: string): Promise<void> {
    this.objects.set(key, await Deno.readFile(path));
    this.writes.push(key);
  }

  delete(key: string): Promise<void> {
    this.objects.delete(key);
    return Promise.resolve();
  }

  list(prefix: string): Promise<ObjectInfo[]> {
    return Promise.resolve(
      [...this.objects]
        .filter(([key]) => key.startsWith(prefix))
        .map(([key, bytes]) => ({ key, size: bytes.byteLength }))
        .sort((a, b) => (a.key < b.key ? -1 : 1)),
    );
  }
}

/**
 * A directory standing in for the bucket, for running a build on a laptop
 * without S3 (`STORE_DIR`). Keys are paths below the directory.
 */
export class FsStore implements ObjectStore {
  readonly #dir: string;

  constructor(dir: string) {
    this.#dir = dir.replace(/\/+$/, "");
  }

  #path(key: string): string {
    if (key.split("/").some((part) => part === ".." || part === "")) {
      throw new StoreError(`bad key ${key}`);
    }
    return `${this.#dir}/${key}`;
  }

  async head(key: string): Promise<ObjectInfo | null> {
    try {
      return { key, size: (await Deno.stat(this.#path(key))).size };
    } catch (error) {
      if (error instanceof Deno.errors.NotFound) return null;
      throw error;
    }
  }

  async get(key: string): Promise<Uint8Array | null> {
    try {
      return await Deno.readFile(this.#path(key));
    } catch (error) {
      if (error instanceof Deno.errors.NotFound) return null;
      throw error;
    }
  }

  async downloadTo(key: string, path: string): Promise<boolean> {
    try {
      await Deno.copyFile(this.#path(key), path);
      return true;
    } catch (error) {
      if (error instanceof Deno.errors.NotFound) return false;
      throw error;
    }
  }

  async putBytes(key: string, bytes: Uint8Array): Promise<void> {
    const path = this.#path(key);
    await Deno.mkdir(path.slice(0, path.lastIndexOf("/")), { recursive: true });
    // Written beside and renamed, so a reader never sees half an object.
    const partial = `${path}.partial`;
    await Deno.writeFile(partial, bytes);
    await Deno.rename(partial, path);
  }

  async putFile(key: string, path: string): Promise<void> {
    const target = this.#path(key);
    await Deno.mkdir(target.slice(0, target.lastIndexOf("/")), {
      recursive: true,
    });
    const partial = `${target}.partial`;
    await Deno.copyFile(path, partial);
    await Deno.rename(partial, target);
  }

  async delete(key: string): Promise<void> {
    try {
      await Deno.remove(this.#path(key));
    } catch (error) {
      if (!(error instanceof Deno.errors.NotFound)) throw error;
    }
  }

  async list(prefix: string): Promise<ObjectInfo[]> {
    const out: ObjectInfo[] = [];
    const walk = async (relative: string) => {
      let entries: Deno.DirEntry[];
      try {
        entries = await Array.fromAsync(
          Deno.readDir(
            relative === "" ? this.#dir : `${this.#dir}/${relative}`,
          ),
        );
      } catch (error) {
        if (error instanceof Deno.errors.NotFound) return;
        throw error;
      }
      for (const entry of entries) {
        const key = relative === "" ? entry.name : `${relative}/${entry.name}`;
        if (entry.isDirectory) await walk(key);
        else if (key.startsWith(prefix) && !key.endsWith(".partial")) {
          out.push({
            key,
            size: (await Deno.stat(`${this.#dir}/${key}`)).size,
          });
        }
      }
    };
    await walk("");
    return out.sort((a, b) => (a.key < b.key ? -1 : 1));
  }
}

/** Parts of a multipart upload that are sent at once. */
const UPLOAD_PARTS = 4;

export interface S3Options {
  endpoint: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  /** Part size of multipart uploads, and the largest single PUT. Default 64 MiB. */
  partBytes?: number;
}

/**
 * Path-style SigV4 client for S3-compatible storage (Railway Buckets, local
 * versitygw). TLS trust comes from the runtime (`DENO_CERT` for the local CA).
 */
export class S3Store implements ObjectStore {
  readonly #aws: AwsClient;
  readonly #base: string;
  readonly #partBytes: number;

  constructor(options: S3Options) {
    this.#aws = new AwsClient({
      accessKeyId: options.accessKeyId,
      secretAccessKey: options.secretAccessKey,
      region: options.region,
      service: "s3",
    });
    this.#base = `${options.endpoint.replace(/\/+$/, "")}/${options.bucket}`;
    this.#partBytes = options.partBytes ?? 64 * 1024 * 1024;
  }

  #url(key: string): string {
    return `${this.#base}/${key.split("/").map(encodeURIComponent).join("/")}`;
  }

  async #send(
    method: string,
    url: string,
    init: { headers?: Record<string, string>; body?: Uint8Array } = {},
  ): Promise<Response> {
    const request = await this.#aws.sign(url, {
      method,
      headers: init.headers,
      body: init.body as BodyInit | undefined,
    });
    return fetch(request);
  }

  async head(key: string): Promise<ObjectInfo | null> {
    const response = await this.#send("HEAD", this.#url(key));
    if (response.status === 404) return null;
    if (!response.ok) throw new StoreError(`HEAD ${key}`, response.status);
    return { key, size: Number(response.headers.get("content-length") ?? 0) };
  }

  async get(key: string): Promise<Uint8Array | null> {
    const response = await this.#send("GET", this.#url(key));
    if (response.status === 404) {
      await response.body?.cancel();
      return null;
    }
    if (!response.ok) throw new StoreError(`GET ${key}`, response.status);
    return new Uint8Array(await response.arrayBuffer());
  }

  async downloadTo(key: string, path: string): Promise<boolean> {
    const url = this.#url(key);
    const response = await this.#send("GET", url);
    if (response.status === 404) {
      await response.body?.cancel();
      return false;
    }
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw new StoreError(`GET ${key}`, response.status);
    }
    // Our own bucket: large objects come in a few ranges at once
    // (`writeBody`).
    await writeBody(response, path, {
      request: (headers) => this.#send("GET", url, { headers }),
      parallel: true,
      maxBytes: Number.MAX_SAFE_INTEGER,
      fail: (status) => new StoreError(`GET ${key}`, status),
      tooLarge: () => new StoreError(`GET ${key}`, 0),
    });
    return true;
  }

  async putBytes(
    key: string,
    bytes: Uint8Array,
    contentType: string,
  ): Promise<void> {
    const response = await this.#send("PUT", this.#url(key), {
      headers: { "content-type": contentType },
      body: bytes,
    });
    await this.#ok(response, `PUT ${key}`);
  }

  /**
   * Files up to one part go out as a single PUT. Larger files use multipart
   * upload, because `fetch` sends a streamed body chunked (S3 needs a length)
   * and a file-backed `Blob` is read into memory whole.
   */
  async putFile(key: string, path: string, contentType: string): Promise<void> {
    const size = (await Deno.stat(path)).size;
    if (size <= this.#partBytes) {
      await this.putBytes(key, await Deno.readFile(path), contentType);
      return;
    }
    const url = this.#url(key);
    const created = await this.#send("POST", `${url}?uploads`, {
      headers: { "content-type": contentType },
    });
    if (!created.ok) {
      await created.body?.cancel();
      throw new StoreError(`POST ${key}`, created.status);
    }
    const uploadId = /<UploadId>([\s\S]*?)<\/UploadId>/.exec(
      await created.text(),
    )?.[1];
    if (uploadId === undefined) throw new StoreError(`POST ${key}`, 0);
    const query = `uploadId=${encodeURIComponent(uploadId)}`;
    const count = Math.ceil(size / this.#partBytes);
    const parts: { n: number; etag: string }[] = new Array(count);
    try {
      // A few parts at once: one stream to the bucket is slower than its link.
      let next = 0;
      const worker = async () => {
        const file = await Deno.open(path, { read: true });
        try {
          while (next < count) {
            const i = next++;
            const offset = i * this.#partBytes;
            const chunk = new Uint8Array(
              Math.min(this.#partBytes, size - offset),
            );
            await file.seek(offset, Deno.SeekMode.Start);
            let filled = 0;
            while (filled < chunk.byteLength) {
              const read = await file.read(chunk.subarray(filled));
              if (read === null) throw new StoreError(`read ${key}`, 0);
              filled += read;
            }
            const n = i + 1;
            const response = await this.#send(
              "PUT",
              `${url}?partNumber=${n}&${query}`,
              { body: chunk },
            );
            await response.body?.cancel();
            const etag = response.headers.get("etag");
            if (!response.ok || etag === null) {
              throw new StoreError(`PUT ${key} part ${n}`, response.status);
            }
            parts[i] = { n, etag };
          }
        } finally {
          file.close();
        }
      };
      const settled = await Promise.allSettled(
        Array.from({ length: Math.min(UPLOAD_PARTS, count) }, worker),
      );
      for (const s of settled) if (s.status === "rejected") throw s.reason;
      const xml = "<CompleteMultipartUpload>" +
        parts.map((p) =>
          `<Part><PartNumber>${p.n}</PartNumber><ETag>${
            p.etag.replaceAll("&", "&amp;").replaceAll('"', "&quot;")
          }</ETag></Part>`
        ).join("") + "</CompleteMultipartUpload>";
      const done = await this.#send("POST", `${url}?${query}`, {
        headers: { "content-type": "application/xml" },
        body: new TextEncoder().encode(xml),
      });
      // S3 can answer 200 with an error document.
      const text = await done.text();
      if (!done.ok || text.includes("<Error>")) {
        throw new StoreError(`POST ${key} complete`, done.status);
      }
    } catch (error) {
      await this.#send("DELETE", `${url}?${query}`).then((r) =>
        r.body?.cancel()
      ).catch(() => {});
      throw error;
    }
  }

  async list(prefix: string): Promise<ObjectInfo[]> {
    const out: ObjectInfo[] = [];
    let token: string | undefined;
    do {
      const url = new URL(this.#base);
      url.searchParams.set("list-type", "2");
      url.searchParams.set("prefix", prefix);
      if (token) url.searchParams.set("continuation-token", token);
      const response = await this.#send("GET", url.toString());
      if (!response.ok) {
        await response.body?.cancel();
        throw new StoreError("list", response.status);
      }
      const xml = await response.text();
      for (const m of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
        const key = /<Key>([\s\S]*?)<\/Key>/.exec(m[1]!)?.[1];
        const size = /<Size>(\d+)<\/Size>/.exec(m[1]!)?.[1];
        if (key !== undefined && size !== undefined) {
          out.push({ key: unescapeXml(key), size: Number(size) });
        }
      }
      token = /<IsTruncated>true<\/IsTruncated>/.test(xml)
        ? /<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/.exec(
          xml,
        )?.[1]
        : undefined;
      if (token !== undefined) token = unescapeXml(token);
    } while (token !== undefined);
    return out;
  }

  async delete(key: string): Promise<void> {
    const response = await this.#send("DELETE", this.#url(key));
    await response.body?.cancel();
    if (!response.ok && response.status !== 404) {
      throw new StoreError(`DELETE ${key}`, response.status);
    }
  }

  async #ok(response: Response, what: string): Promise<void> {
    await response.body?.cancel();
    // The body can echo request details, so it stays out of the message.
    if (!response.ok) throw new StoreError(what, response.status);
  }
}

function unescapeXml(text: string): string {
  return text
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replaceAll("&amp;", "&");
}
