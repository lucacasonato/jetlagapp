// Uploads the web build's source maps to the private `symbols` bucket under
// `js/{bundleId}/{path}.map` and takes them out of the build output, so they
// never reach the Website or the bundle zip (05 §9.4, §10.6). The api reads
// them back when it resolves stacks (`server/src/telemetry/symbolicate.ts`).
import { AwsClient } from "aws4fetch";

/** The one call the upload needs. */
export interface SymbolStore {
  put(key: string, body: Uint8Array, contentType: string): Promise<void>;
}

const BUNDLE_ID = /^[A-Za-z0-9._-]{1,64}$/;

export function sourceMapKey(bundleId: string, relativePath: string): string {
  return `js/${bundleId}/${relativePath}`;
}

async function* walk(dir: string, prefix = ""): AsyncGenerator<string> {
  for await (const entry of Deno.readDir(dir)) {
    const relative = `${prefix}${entry.name}`;
    if (entry.isDirectory) yield* walk(`${dir}/${entry.name}`, `${relative}/`);
    else if (entry.isFile) yield relative;
  }
}

export interface UploadOptions {
  /** The build output, such as `apps/web/dist`. */
  dir: string;
  bundleId: string;
  store: SymbolStore;
  /** Delete the maps and the `sourceMappingURL` comments afterwards. Default true. */
  remove?: boolean;
  /** List what would happen and change nothing. */
  dryRun?: boolean;
}

export interface UploadResult {
  /** Bucket keys, in upload order. */
  uploaded: string[];
  /** Files that had a `sourceMappingURL` comment removed. */
  stripped: string[];
}

const MAP_COMMENT = /\n?\/[/*][#@] sourceMappingURL=[^\n]*(?:\*\/)?\s*$/;

export async function uploadSourceMaps(
  options: UploadOptions,
): Promise<UploadResult> {
  const { dir, bundleId, store } = options;
  if (!BUNDLE_ID.test(bundleId)) {
    throw new Error(`invalid bundle id: ${JSON.stringify(bundleId)}`);
  }
  const files: string[] = [];
  for await (const file of walk(dir)) files.push(file);
  files.sort();
  const maps = files.filter((f) => f.endsWith(".map"));
  if (maps.length === 0) {
    throw new Error(
      `no source maps in ${dir}; build with sourcemap: "hidden" so they exist`,
    );
  }
  const result: UploadResult = { uploaded: [], stripped: [] };
  for (const map of maps) {
    const key = sourceMapKey(bundleId, map);
    if (options.dryRun !== true) {
      await store.put(
        key,
        await Deno.readFile(`${dir}/${map}`),
        "application/json",
      );
    }
    result.uploaded.push(key);
  }
  if (options.remove === false || options.dryRun === true) return result;
  // Only after every upload has succeeded, so a failed run leaves the build intact.
  for (const map of maps) await Deno.remove(`${dir}/${map}`);
  for (const file of files) {
    if (!/\.(js|mjs|css)$/.test(file)) continue;
    const text = await Deno.readTextFile(`${dir}/${file}`);
    const cleaned = text.replace(MAP_COMMENT, "\n");
    if (cleaned !== text) {
      await Deno.writeTextFile(`${dir}/${file}`, cleaned);
      result.stripped.push(file);
    }
  }
  return result;
}

export interface S3SymbolStoreOptions {
  /** `https://host`, no bucket and no trailing slash. */
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
}

/** Path-style S3 PUTs signed with SigV4 (Railway Buckets). */
export class S3SymbolStore implements SymbolStore {
  readonly #aws: AwsClient;
  readonly #base: string;

  constructor(options: S3SymbolStoreOptions) {
    this.#aws = new AwsClient({
      accessKeyId: options.accessKeyId,
      secretAccessKey: options.secretAccessKey,
      region: options.region,
      service: "s3",
    });
    this.#base = `${options.endpoint.replace(/\/+$/, "")}/${options.bucket}`;
  }

  async put(
    key: string,
    body: Uint8Array,
    contentType: string,
  ): Promise<void> {
    const path = key.split("/").map(encodeURIComponent).join("/");
    const response = await this.#aws.fetch(`${this.#base}/${path}`, {
      method: "PUT",
      body: body as BodyInit,
      headers: { "content-type": contentType },
    });
    if (!response.ok) {
      const text = (await response.text()).slice(0, 200);
      throw new Error(`put ${key}: ${response.status} ${text}`);
    }
    await response.body?.cancel();
  }

  /** `null` for a key that does not exist. */
  async get(key: string): Promise<Uint8Array | null> {
    const path = key.split("/").map(encodeURIComponent).join("/");
    const response = await this.#aws.fetch(`${this.#base}/${path}`);
    if (response.status === 404) {
      await response.body?.cancel();
      return null;
    }
    if (!response.ok) {
      const text = (await response.text()).slice(0, 200);
      throw new Error(`get ${key}: ${response.status} ${text}`);
    }
    return new Uint8Array(await response.arrayBuffer());
  }
}
