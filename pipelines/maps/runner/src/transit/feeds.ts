// Fetching the selected GTFS feeds from their publishers (02 §2.9). One fetch
// per feed version: files are cached in the object store by sha256, together
// with a sidecar that says where they came from and under which licence.
import { createHash } from "node:crypto";
import type { FeedVersionRef } from "@jetlag/geo/format";
import type { FeedSelection } from "@jetlag/maps-protocol";
import { BuildFailure } from "../errors.ts";
import { download } from "../sources.ts";
import type { ObjectStore } from "../store.ts";
import {
  type CatalogSnapshot,
  type CatalogSource,
  loadCatalog,
} from "./catalog.ts";
import { csvRows } from "./csv.ts";

/** What the sources say about who published a feed and under what terms. */
export interface FeedLicense {
  spdx?: string;
  url?: string;
  publisher?: string;
  publisherUrl?: string;
  attributionText?: string;
}

/** What is stored next to a cached feed file, and all a build needs to know about it. */
export interface FeedInfo {
  feedId: string;
  catalog: FeedSelection["catalog"];
  /** Where the file came from. */
  url: string;
  fetchedAt: string;
  bytes: number;
  license: FeedLicense;
  /** The catalog's `drop-shapes` and `drop-agency-names` fix flags. */
  dropShapes: boolean;
  dropAgencyNames: string[];
  /**
   * Fix flags of the catalog that this pipeline does not apply yet
   * (`use-gtfsclean`, `fix`, scripts). Recorded so that it is visible.
   */
  unappliedFixes: string[];
}

export interface LoadedFeed {
  selection: FeedSelection;
  /** Local copy of the zip. */
  path: string;
  ref: FeedVersionRef;
  info: FeedInfo;
}

export interface FeedDeps {
  store: ObjectStore;
  now: () => Temporal.Instant;
  fetchFn: typeof fetch | undefined;
  maxBytes: number;
  workDir: string;
  catalogCommit: string | undefined;
  progress: (code: string, extra?: { bytes?: number; count?: number }) => void;
}

const zipKey = (sha256: string) => `sources/gtfs/${sha256}.zip`;
const infoKey = (sha256: string) => `sources/gtfs/${sha256}.json`;

const invalid = (reason: string, feed: string) =>
  new BuildFailure("input.invalid", { reason, feed });

interface Resolved {
  url: string;
  license: FeedLicense;
  dropShapes: boolean;
  dropAgencyNames: string[];
  unappliedFixes: string[];
}

function licenseOf(source: CatalogSource | undefined): FeedLicense {
  const l = source?.license;
  if (!l) return {};
  return {
    ...(l["spdx-identifier"] ? { spdx: l["spdx-identifier"] } : {}),
    ...(l.url ? { url: l.url } : {}),
    ...(l.publisher ? { publisher: l.publisher } : {}),
    ...(l["publisher-url"] ? { publisherUrl: l["publisher-url"] } : {}),
    ...(l["attribution-text"]
      ? { attributionText: l["attribution-text"] }
      : {}),
  };
}

function checkUrl(url: string, feed: string): string {
  if (!/^https?:\/\//.test(url)) throw invalid("feed.url_scheme", feed);
  return url;
}

/** Catalog entries whose fix flags we don't act on. */
function unapplied(source: CatalogSource): string[] {
  const flags = [
    "use-gtfsclean",
    "fix",
    "fix-csv-quotes",
    "script",
    "extend-calendar",
  ];
  return flags.filter((f) => {
    const v = source[f];
    return v !== undefined && v !== false;
  });
}

/** Resolves `function` entries of the catalog. Only the one that is a plain JSON API. */
async function viaFunction(
  source: CatalogSource,
  url: string,
  fetchFn: typeof fetch,
  feed: string,
): Promise<string> {
  if (source.function !== "data_public_lu_latest_resource") {
    throw invalid("feed.unsupported", feed);
  }
  const response = await fetchFn(url);
  if (!response.ok) {
    await response.body?.cancel();
    throw new BuildFailure("source.unavailable", {
      source: "catalog",
      status: response.status,
    });
  }
  const body = await response.json() as {
    resources?: { last_modified: string; latest: string }[];
  };
  // ISO timestamps with one offset sort as text.
  const newest =
    (body.resources ?? []).toSorted((a, b) =>
      a.last_modified < b.last_modified ? 1 : -1
    )[0];
  if (!newest) throw new BuildFailure("source.unavailable", { source: "feed" });
  return newest.latest;
}

const MDB_CSV = "https://files.mobilitydatabase.org/feeds_v2.csv";

/** The publisher URL and licence of a Mobility Database feed. */
async function viaMdb(
  id: string,
  fetchFn: typeof fetch,
  feed: string,
): Promise<{ url: string; license: FeedLicense }> {
  const response = await fetchFn(MDB_CSV);
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new BuildFailure("source.unavailable", {
      source: "catalog",
      status: response.status,
    });
  }
  for await (const row of csvRows(response.body)) {
    if (row("id") !== id) continue;
    const url = row("urls.direct_download");
    if (url === "") break;
    const license = row("urls.license");
    const provider = row("provider");
    return {
      url: checkUrl(url, feed),
      license: {
        ...(license ? { url: license } : {}),
        ...(provider ? { publisher: provider } : {}),
      },
    };
  }
  throw invalid("feed.not_in_catalog", feed);
}

async function resolve(
  selection: FeedSelection,
  catalog: () => Promise<CatalogSnapshot>,
  fetchFn: typeof fetch,
): Promise<Resolved> {
  const feed = selection.feedId;
  const plain = {
    dropShapes: false,
    dropAgencyNames: [] as string[],
    unappliedFixes: [] as string[],
  };
  if (selection.catalog === "manual") {
    return { url: checkUrl(selection.url!, feed), license: {}, ...plain };
  }
  if (selection.catalog === "mdb") {
    const { url, license } = await viaMdb(feed, fetchFn, feed);
    return { url, license, ...plain };
  }

  // Transitous: `{region file}/{source name}`.
  const slash = feed.indexOf("/");
  const region = (await catalog()).regions[feed.slice(0, slash)];
  const name = feed.slice(slash + 1);
  const sources = (region?.sources ?? []).filter((s) =>
    s.name === name && s.type !== "url"
  );
  const source = sources[0];
  if (slash < 0 || !source) throw invalid("feed.not_in_catalog", feed);
  if (source.skip) throw invalid("feed.skipped", feed);

  const flags = {
    dropShapes: source["drop-shapes"] === true,
    dropAgencyNames: source["drop-agency-names"] ?? [],
    unappliedFixes: unapplied(source),
  };
  let license = licenseOf(source);
  if (source.type === "mobility-database" && source["mdb-id"]) {
    const mdb = await viaMdb(source["mdb-id"], fetchFn, feed);
    license = { ...mdb.license, ...license };
    return { url: mdb.url, license, ...flags };
  }
  if (source.type === "http") {
    let url = source["url-override"] ?? source.url;
    if (!url) throw invalid("feed.not_in_catalog", feed);
    checkUrl(url, feed);
    if (source.function) url = await viaFunction(source, url, fetchFn, feed);
    return { url: checkUrl(url, feed), license, ...flags };
  }
  // `ftp` and `transitland-atlas` have no resolver here yet.
  throw invalid("feed.unsupported", feed);
}

async function sha256File(path: string): Promise<string> {
  const hash = createHash("sha256");
  const file = await Deno.open(path, { read: true });
  for await (const chunk of file.readable) hash.update(chunk);
  return hash.digest("hex");
}

/**
 * Makes every selected feed available as a local file and says which version
 * it is. A feed pinned by hash that is in the cache needs no network.
 */
export async function loadFeeds(
  selections: readonly FeedSelection[],
  deps: FeedDeps,
): Promise<LoadedFeed[]> {
  const fetchFn = deps.fetchFn ?? fetch;
  let snapshot: Promise<CatalogSnapshot> | undefined;
  const catalog = () =>
    snapshot ??= loadCatalog(deps.store, deps.now, {
      ...(deps.catalogCommit === undefined
        ? {}
        : { commit: deps.catalogCommit }),
      ...(deps.fetchFn === undefined ? {} : { fetchFn: deps.fetchFn }),
    });

  const out: LoadedFeed[] = [];
  const decoder = new TextDecoder();
  await Deno.mkdir(`${deps.workDir}/feeds`, { recursive: true });
  for (const [i, selection] of selections.entries()) {
    const path = `${deps.workDir}/feeds/${i}.zip`;
    let sha256 = selection.sha256;
    let info: FeedInfo | undefined;

    // Pinned and cached: nothing to ask the publisher.
    if (sha256 !== undefined) {
      const sidecar = await deps.store.get(infoKey(sha256));
      if (sidecar && await deps.store.downloadTo(zipKey(sha256), path)) {
        info = JSON.parse(decoder.decode(sidecar)) as FeedInfo;
        deps.progress("feeds.cache_hit", { count: i + 1 });
      }
    }

    if (info === undefined) {
      const resolved = await resolve(selection, catalog, fetchFn);
      deps.progress("feeds.download", { count: i + 1 });
      const got = await download(resolved.url, path, {
        maxBytes: deps.maxBytes,
        ...(deps.fetchFn === undefined ? {} : { fetchFn: deps.fetchFn }),
        source: "feed",
      });
      if (sha256 !== undefined && got.sha256 !== sha256) {
        // The publisher has replaced the file the author pinned.
        throw new BuildFailure("source.unavailable", {
          source: "feed",
          reason: "changed",
        });
      }
      sha256 = got.sha256;
      // The first sidecar for a file wins, so that a version always reads the same.
      const existing = await deps.store.get(infoKey(sha256));
      if (existing) {
        info = JSON.parse(decoder.decode(existing)) as FeedInfo;
      } else {
        info = {
          feedId: selection.feedId,
          catalog: selection.catalog,
          url: resolved.url,
          fetchedAt: deps.now().toString(),
          bytes: got.bytes,
          license: resolved.license,
          dropShapes: resolved.dropShapes,
          dropAgencyNames: resolved.dropAgencyNames,
          unappliedFixes: resolved.unappliedFixes,
        };
        if (!await deps.store.head(zipKey(sha256))) {
          await deps.store.putFile(zipKey(sha256), path, "application/zip");
        }
        await deps.store.putBytes(
          infoKey(sha256),
          new TextEncoder().encode(JSON.stringify(info)),
          "application/json",
        );
      }
    } else if (sha256 !== undefined && await sha256File(path) !== sha256) {
      throw new BuildFailure("store.failed", { status: 0 });
    }

    out.push({
      selection,
      path,
      info,
      ref: {
        catalog: selection.catalog,
        feedId: selection.feedId,
        sha256: sha256!,
        fetchedAt: info.fetchedAt,
      },
    });
  }
  return out;
}
