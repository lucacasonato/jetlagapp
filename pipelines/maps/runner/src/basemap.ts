import { BuildFailure } from "./errors.ts";

// Which Protomaps build the basemap is cut from (02 §2.8). build.protomaps.com
// keeps only the last week of daily builds, so a pinned build goes away. The
// build that was used is written to the version's source snapshot, which makes
// the version reproducible from the extract we store for it.

export interface BasemapSettings {
  /** `https://build.protomaps.com`, or a directory of `{build}.pmtiles` files. */
  basemapBase: string;
  /** JSON list of the builds that exist: `[{ "key": "20261229.pmtiles" }, ...]`. */
  basemapBuildsUrl: string;
}

const BUILD_KEY = /^(\d{8})\.pmtiles$/;

/** The newest build of a Protomaps `builds.json`, or `undefined` if it lists none. */
export function latestBuild(listing: unknown): string | undefined {
  if (!Array.isArray(listing)) return undefined;
  let latest: string | undefined;
  for (const entry of listing) {
    const key = (entry as { key?: unknown } | null)?.key;
    const build = typeof key === "string"
      ? BUILD_KEY.exec(key)?.[1]
      : undefined;
    if (build !== undefined && (latest === undefined || build > latest)) {
      latest = build;
    }
  }
  return latest;
}

const unavailable = (cause?: unknown) =>
  new BuildFailure("source.unavailable", { source: "basemap" }, { cause });

const isRemote = (base: string) => /^https?:\/\//.test(base);

/** Does the build exist? One one-byte range request: the file is 140 GB. */
async function exists(
  url: string,
  fetchFn: typeof fetch,
): Promise<boolean> {
  let response: Response;
  try {
    response = await fetchFn(url, { headers: { range: "bytes=0-0" } });
  } catch (error) {
    throw unavailable(error);
  }
  await response.body?.cancel();
  if (response.status === 200 || response.status === 206) return true;
  if (response.status === 404) return false;
  throw unavailable(new Error(`basemap build answered ${response.status}`));
}

async function latestOf(
  settings: BasemapSettings,
  fetchFn: typeof fetch,
): Promise<string> {
  let listing: unknown;
  if (isRemote(settings.basemapBase)) {
    try {
      const response = await fetchFn(settings.basemapBuildsUrl);
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error(`build listing answered ${response.status}`);
      }
      listing = await response.json();
    } catch (error) {
      throw unavailable(error);
    }
  } else {
    // A directory (fixtures, self-test): its file names are the listing.
    const keys: { key: string }[] = [];
    try {
      for await (const file of Deno.readDir(settings.basemapBase)) {
        keys.push({ key: file.name });
      }
    } catch (error) {
      throw unavailable(error);
    }
    listing = keys;
  }
  const latest = latestBuild(listing);
  if (latest === undefined) throw unavailable(new Error("no builds listed"));
  return latest;
}

export interface ResolvedBasemap {
  /** The build the basemap is cut from. */
  build: string;
  /** The pinned build was not available and `build` replaced it. */
  replaced: boolean;
}

/**
 * Picks the Protomaps build to cut the basemap from. A pinned build is used
 * when it exists. Without one, or when Protomaps no longer serves it (404),
 * the newest listed build is used. Never retries.
 */
export async function resolveBasemapBuild(
  settings: BasemapSettings,
  pinned: string | undefined,
  fetchFn: typeof fetch = fetch,
): Promise<ResolvedBasemap> {
  if (pinned !== undefined) {
    const present = isRemote(settings.basemapBase)
      ? await exists(`${settings.basemapBase}/${pinned}.pmtiles`, fetchFn)
      : await Deno.stat(`${settings.basemapBase}/${pinned}.pmtiles`).then(
        () => true,
        () => false,
      );
    if (present) return { build: pinned, replaced: false };
  }
  return {
    build: await latestOf(settings, fetchFn),
    replaced: pinned !== undefined,
  };
}
