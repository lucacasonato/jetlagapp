export interface BlobMetadata {
  key: string;
  size: number;
  contentType: string;
}

export interface Blob extends BlobMetadata {
  bytes: Uint8Array;
}

export interface BlobRange {
  offset: number;
  length: number;
}

/**
 * Object storage. Keys are `/`-separated paths without `.` or `..` segments.
 * TODO(SRV-07a): presigned multipart upload and GET live on the S3 driver.
 */
export interface BlobStore {
  put(
    key: string,
    bytes: Uint8Array,
    options?: { contentType?: string },
  ): Promise<BlobMetadata>;
  /** Returns `null` if the key doesn't exist. `range` reads part of the object. */
  get(key: string, range?: BlobRange): Promise<Blob | null>;
  head(key: string): Promise<BlobMetadata | null>;
  delete(key: string): Promise<void>;
  /** Keys with the given prefix, in lexicographic order. */
  list(prefix?: string): Promise<BlobMetadata[]>;
}

/** A store that can hand out URLs the clients read from directly. */
export interface PresigningBlobStore extends BlobStore {
  /**
   * A GET URL for one key. The signature is dated `signedAt` (default: now)
   * and `expires` counts from then, so the same arguments give the same URL.
   */
  presignGet(
    key: string,
    options: { expires: Temporal.Duration; signedAt?: Temporal.Instant },
  ): Promise<{ url: string; expiresAt: Temporal.Instant }>;
}

export function canPresign(store: BlobStore): store is PresigningBlobStore {
  return typeof (store as Partial<PresigningBlobStore>).presignGet ===
    "function";
}

export class InvalidBlobKeyError extends Error {
  readonly code = "blob.invalid_key";
  constructor(key: string) {
    super(`Invalid blob key: ${JSON.stringify(key)}`);
    this.name = "InvalidBlobKeyError";
  }
}

const DEFAULT_CONTENT_TYPE = "application/octet-stream";

function keyError(key: string): InvalidBlobKeyError | undefined {
  const segments = key.split("/");
  if (
    key === "" || key.includes("\0") || key.includes("\\") ||
    segments.some((s) => s === "" || s === "." || s === "..")
  ) {
    return new InvalidBlobKeyError(key);
  }
}

function checkKey(key: string): void {
  const error = keyError(key);
  if (error) throw error;
}

function slice(bytes: Uint8Array, range?: BlobRange): Uint8Array {
  if (!range) return bytes;
  return bytes.slice(range.offset, range.offset + range.length);
}

export class MemoryBlobStore implements BlobStore {
  readonly #objects = new Map<
    string,
    { bytes: Uint8Array; contentType: string }
  >();

  put(
    key: string,
    bytes: Uint8Array,
    options: { contentType?: string } = {},
  ): Promise<BlobMetadata> {
    const invalid = keyError(key);
    if (invalid) return Promise.reject(invalid);
    const contentType = options.contentType ?? DEFAULT_CONTENT_TYPE;
    this.#objects.set(key, { bytes: bytes.slice(), contentType });
    return Promise.resolve({ key, size: bytes.byteLength, contentType });
  }

  get(key: string, range?: BlobRange): Promise<Blob | null> {
    const invalid = keyError(key);
    if (invalid) return Promise.reject(invalid);
    const object = this.#objects.get(key);
    if (!object) return Promise.resolve(null);
    return Promise.resolve({
      key,
      size: object.bytes.byteLength,
      contentType: object.contentType,
      bytes: slice(object.bytes, range),
    });
  }

  head(key: string): Promise<BlobMetadata | null> {
    const invalid = keyError(key);
    if (invalid) return Promise.reject(invalid);
    const object = this.#objects.get(key);
    return Promise.resolve(
      object
        ? {
          key,
          size: object.bytes.byteLength,
          contentType: object.contentType,
        }
        : null,
    );
  }

  delete(key: string): Promise<void> {
    const invalid = keyError(key);
    if (invalid) return Promise.reject(invalid);
    this.#objects.delete(key);
    return Promise.resolve();
  }

  list(prefix = ""): Promise<BlobMetadata[]> {
    const out: BlobMetadata[] = [];
    for (const [key, o] of this.#objects) {
      if (key.startsWith(prefix)) {
        out.push({ key, size: o.bytes.byteLength, contentType: o.contentType });
      }
    }
    return Promise.resolve(out.sort((a, b) => (a.key < b.key ? -1 : 1)));
  }
}

/**
 * Stores each object as a file under `root` (`.local/blobs` in dev) with a
 * `<key>.meta` sidecar holding the content type. Dev only. Keys are checked by
 * `checkKey`, so they can't leave `root`.
 */
export class FsBlobStore implements BlobStore {
  readonly #root: string;

  constructor(root: string) {
    this.#root = root.replace(/\/+$/, "");
  }

  #path(key: string): string {
    checkKey(key);
    if (key.endsWith(".meta")) throw new InvalidBlobKeyError(key);
    return `${this.#root}/${key}`;
  }

  async put(
    key: string,
    bytes: Uint8Array,
    options: { contentType?: string } = {},
  ): Promise<BlobMetadata> {
    const path = this.#path(key);
    const contentType = options.contentType ?? DEFAULT_CONTENT_TYPE;
    await Deno.mkdir(path.slice(0, path.lastIndexOf("/")), { recursive: true });
    await Deno.writeFile(path, bytes);
    await Deno.writeTextFile(path + ".meta", contentType);
    return { key, size: bytes.byteLength, contentType };
  }

  async get(key: string, range?: BlobRange): Promise<Blob | null> {
    const path = this.#path(key);
    try {
      const bytes = await Deno.readFile(path);
      return {
        key,
        size: bytes.byteLength,
        contentType: await this.#contentType(path),
        bytes: slice(bytes, range),
      };
    } catch (error) {
      if (isNotFound(error)) return null;
      throw error;
    }
  }

  async head(key: string): Promise<BlobMetadata | null> {
    const path = this.#path(key);
    try {
      const info = await Deno.stat(path);
      if (!info.isFile) return null;
      return {
        key,
        size: info.size,
        contentType: await this.#contentType(path),
      };
    } catch (error) {
      if (isNotFound(error)) return null;
      throw error;
    }
  }

  async delete(key: string): Promise<void> {
    const path = this.#path(key);
    await removeIfExists(path);
    await removeIfExists(path + ".meta");
  }

  async list(prefix = ""): Promise<BlobMetadata[]> {
    const out: BlobMetadata[] = [];
    const walk = async (dir: string, keyPrefix: string): Promise<void> => {
      try {
        for await (const entry of Deno.readDir(dir)) {
          const key = keyPrefix + entry.name;
          if (entry.isDirectory) await walk(`${dir}/${entry.name}`, key + "/");
          else if (!entry.name.endsWith(".meta") && key.startsWith(prefix)) {
            const meta = await this.head(key);
            if (meta) out.push(meta);
          }
        }
      } catch (error) {
        if (!isNotFound(error)) throw error;
      }
    };
    await walk(this.#root, "");
    return out.sort((a, b) => (a.key < b.key ? -1 : 1));
  }

  async #contentType(path: string): Promise<string> {
    try {
      return await Deno.readTextFile(path + ".meta");
    } catch (error) {
      if (isNotFound(error)) return DEFAULT_CONTENT_TYPE;
      throw error;
    }
  }
}

async function removeIfExists(path: string): Promise<void> {
  try {
    await Deno.remove(path);
  } catch (error) {
    if (!isNotFound(error)) throw error;
  }
}

function isNotFound(error: unknown): boolean {
  return error instanceof Deno.errors.NotFound ||
    error instanceof Deno.errors.NotADirectory;
}
