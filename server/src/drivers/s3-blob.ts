// A `BlobStore` over one S3 bucket. The map pipeline writes the published map
// versions to the `maps` bucket (05 §3.5), and the geo engine and the publish
// step read them back through this.
import {
  type Blob,
  type BlobMetadata,
  type BlobRange,
  InvalidBlobKeyError,
  type PresigningBlobStore,
} from "./blob.ts";
import type { ObjectStorage } from "./s3.ts";

const DEFAULT_CONTENT_TYPE = "application/octet-stream";

async function readAll(body: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  return new Uint8Array(await new Response(body).arrayBuffer());
}

export class S3BlobStore implements PresigningBlobStore {
  readonly #storage: ObjectStorage;

  constructor(storage: ObjectStorage) {
    this.#storage = storage;
  }

  async presignGet(
    key: string,
    options: { expires: Temporal.Duration; signedAt?: Temporal.Instant },
  ): Promise<{ url: string; expiresAt: Temporal.Instant }> {
    checkKey(key);
    const { url, expiresAt } = await this.#storage.presignGet(key, options);
    return { url, expiresAt };
  }

  async put(
    key: string,
    bytes: Uint8Array,
    options: { contentType?: string } = {},
  ): Promise<BlobMetadata> {
    checkKey(key);
    const contentType = options.contentType ?? DEFAULT_CONTENT_TYPE;
    await this.#storage.put(key, bytes, { contentType });
    return { key, size: bytes.byteLength, contentType };
  }

  async get(key: string, range?: BlobRange): Promise<Blob | null> {
    checkKey(key);
    const object = await this.#storage.get(key, range);
    if (object === null) return null;
    const bytes = await readAll(object.body);
    return {
      key,
      size: bytes.byteLength,
      contentType: object.contentType ?? DEFAULT_CONTENT_TYPE,
      bytes,
    };
  }

  async head(key: string): Promise<BlobMetadata | null> {
    checkKey(key);
    const info = await this.#storage.head(key);
    return info === null ? null : {
      key,
      size: info.size,
      contentType: DEFAULT_CONTENT_TYPE,
    };
  }

  async delete(key: string): Promise<void> {
    checkKey(key);
    await this.#storage.delete(key);
  }

  async list(prefix = ""): Promise<BlobMetadata[]> {
    const items = await this.#storage.list(prefix);
    return items.map((item) => ({
      key: item.key,
      size: item.size,
      contentType: DEFAULT_CONTENT_TYPE,
    }));
  }
}

function checkKey(key: string): void {
  const segments = key.split("/");
  if (
    key === "" || key.includes("\0") || key.includes("\\") ||
    segments.some((s) => s === "" || s === "." || s === "..")
  ) {
    throw new InvalidBlobKeyError(key);
  }
}
