import { AwsClient } from "aws4fetch";

/** The few object-store calls the backup tools need. */
export interface ObjectStore {
  put(key: string, body: Uint8Array, contentType?: string): Promise<void>;
  get(key: string): Promise<Uint8Array>;
  /** Keys under `prefix`, sorted. */
  list(prefix: string): Promise<string[]>;
  delete(key: string): Promise<void>;
}

/** A single PUT is limited to 5 GiB on S3. Multipart is not implemented. */
export const MAX_OBJECT_BYTES = 5 * 1024 ** 3;

export interface S3StoreOptions {
  /** `https://host`, no bucket and no trailing slash. */
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** PEM of a private CA, for the local stack. */
  caCert?: string;
  /** Path-style addressing (`host/bucket/key`). Defaults to true. */
  pathStyle?: boolean;
}

/** S3-compatible store over SigV4 (Railway Buckets, versitygw, any provider). */
export class S3Store implements ObjectStore {
  readonly #aws: AwsClient;
  readonly #http: Deno.HttpClient | undefined;
  readonly #base: string;

  constructor(options: S3StoreOptions) {
    this.#aws = new AwsClient({
      accessKeyId: options.accessKeyId,
      secretAccessKey: options.secretAccessKey,
      region: options.region,
      service: "s3",
    });
    this.#http = options.caCert
      ? Deno.createHttpClient({ caCerts: [options.caCert] })
      : undefined;
    const endpoint = new URL(options.endpoint);
    this.#base = options.pathStyle === false
      ? `${endpoint.protocol}//${options.bucket}.${endpoint.host}`
      : `${endpoint.protocol}//${endpoint.host}/${options.bucket}`;
  }

  close(): void {
    this.#http?.close();
  }

  async #send(
    method: string,
    path: string,
    init: { body?: Uint8Array; headers?: HeadersInit } = {},
  ): Promise<Response> {
    const request = await this.#aws.sign(`${this.#base}${path}`, {
      method,
      body: init.body as BodyInit | undefined,
      headers: init.headers,
    });
    return fetch(request, { client: this.#http } as RequestInit);
  }

  async #ok(response: Response, what: string): Promise<Response> {
    if (!response.ok) {
      const text = (await response.text()).slice(0, 300);
      throw new Error(`${what}: ${response.status} ${text}`);
    }
    return response;
  }

  /** Creates the bucket if it doesn't exist. For the local stack and tests. */
  async createBucket(): Promise<void> {
    const response = await this.#send("PUT", "");
    // 409: the bucket exists already.
    if (response.status !== 409) await this.#ok(response, "create bucket");
    await response.body?.cancel();
  }

  async put(
    key: string,
    body: Uint8Array,
    contentType = "application/octet-stream",
  ): Promise<void> {
    if (body.byteLength > MAX_OBJECT_BYTES) {
      throw new Error(
        `${key}: ${body.byteLength} bytes is over the 5 GiB limit`,
      );
    }
    const response = await this.#send("PUT", `/${encodeKey(key)}`, {
      body,
      headers: { "content-type": contentType },
    });
    await this.#ok(response, `put ${key}`);
    await response.body?.cancel();
  }

  async get(key: string): Promise<Uint8Array> {
    const response = await this.#ok(
      await this.#send("GET", `/${encodeKey(key)}`),
      `get ${key}`,
    );
    return new Uint8Array(await response.arrayBuffer());
  }

  async list(prefix: string): Promise<string[]> {
    const keys: string[] = [];
    let token: string | undefined;
    do {
      const query = new URLSearchParams({ "list-type": "2", prefix });
      if (token) query.set("continuation-token", token);
      const response = await this.#ok(
        await this.#send("GET", `/?${query.toString().replaceAll("+", "%20")}`),
        `list ${prefix}`,
      );
      const xml = await response.text();
      for (const match of xml.matchAll(/<Key>([^<]*)<\/Key>/g)) {
        keys.push(unescapeXml(match[1]));
      }
      token = /<IsTruncated>true<\/IsTruncated>/.test(xml)
        ? xml.match(/<NextContinuationToken>([^<]*)<\/NextContinuationToken>/)
          ?.[1]
        : undefined;
      if (token) token = unescapeXml(token);
    } while (token);
    return keys.sort();
  }

  async delete(key: string): Promise<void> {
    const response = await this.#send("DELETE", `/${encodeKey(key)}`);
    await this.#ok(response, `delete ${key}`);
    await response.body?.cancel();
  }
}

function encodeKey(key: string): string {
  return key.split("/").map(encodeURIComponent).join("/");
}

function unescapeXml(text: string): string {
  return text.replaceAll("&lt;", "<").replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"').replaceAll("&apos;", "'")
    .replaceAll("&amp;", "&");
}

/** In-memory store for tests. */
export class MemoryStore implements ObjectStore {
  readonly objects = new Map<string, Uint8Array>();

  put(key: string, body: Uint8Array): Promise<void> {
    this.objects.set(key, body.slice());
    return Promise.resolve();
  }

  get(key: string): Promise<Uint8Array> {
    const body = this.objects.get(key);
    if (!body) return Promise.reject(new Error(`get ${key}: not found`));
    return Promise.resolve(body.slice());
  }

  list(prefix: string): Promise<string[]> {
    return Promise.resolve(
      [...this.objects.keys()].filter((key) => key.startsWith(prefix)).sort(),
    );
  }

  delete(key: string): Promise<void> {
    this.objects.delete(key);
    return Promise.resolve();
  }
}
