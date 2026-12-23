// Land polygons (osmdata.openstreetmap.de, 02 §2.2): the sea is everything
// that is not land. The file is large (about 900 MB), so it is cached in S3
// once per month, like the OSM extracts.
import { baseUrl, download } from "../sources.ts";
import type { ObjectStore } from "../store.ts";

const FILE_NAME = "land-polygons-split-4326.zip";

export interface LandSettings {
  /** URL or directory with `land-polygons-split-4326.zip`. */
  landBase: string;
  limits: { maxExtractBytes: number };
}

/** Cache key of the month's file. The month is the one of the OSM extract. */
export function landCacheKey(extractDate: string): string {
  return `sources/land/${extractDate.slice(0, 7)}/${FILE_NAME}`;
}

/**
 * Puts the land polygon zip at `path`, from the S3 cache or, once per month,
 * from the source. Returns true when it came from the cache.
 */
export async function fetchLandZip(options: {
  store: ObjectStore;
  settings: LandSettings;
  extractDate: string;
  path: string;
  now: () => Temporal.Instant;
  fetchFn?: typeof fetch;
  onProgress?: (bytes: number, total: number | undefined) => void;
}): Promise<boolean> {
  const { store, settings, path } = options;
  const key = landCacheKey(options.extractDate);
  const sidecarBytes = await store.get(`${key}.json`);
  if (sidecarBytes) {
    const sidecar = JSON.parse(new TextDecoder().decode(sidecarBytes)) as {
      bytes: number;
    };
    if (
      await store.downloadTo(key, path) &&
      (await Deno.stat(path)).size === sidecar.bytes
    ) return true;
  }
  const got = await download(
    `${baseUrl(settings.landBase)}/${FILE_NAME}`,
    path,
    {
      maxBytes: settings.limits.maxExtractBytes,
      fetchFn: options.fetchFn,
      onProgress: options.onProgress,
      source: "land",
    },
  );
  await store.putFile(key, path, "application/zip");
  await store.putBytes(
    `${key}.json`,
    new TextEncoder().encode(JSON.stringify({
      sha256: got.sha256,
      bytes: got.bytes,
      month: options.extractDate.slice(0, 7),
      fetchedAt: options.now().toString(),
    })),
    "application/json",
  );
  return false;
}
