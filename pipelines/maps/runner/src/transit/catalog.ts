// The Transitous feed catalog (02 §1.5, §2.9; 05 §16): region files only. Feeds
// are never fetched from Transitous, only from the publishers' URLs that these
// files list. A snapshot is the region files of one repository commit, kept in
// the object store so that builds are repeatable and offline-capable.
import { z } from "zod";
import { canonicalJson } from "@jetlag/geo/format";
import { BuildFailure } from "../errors.ts";
import type { ObjectStore } from "../store.ts";

const REPO = "public-transport/transitous";

const License = z.looseObject({
  "spdx-identifier": z.string().optional(),
  url: z.string().optional(),
  publisher: z.string().optional(),
  "publisher-url": z.string().optional(),
  "attribution-text": z.string().optional(),
});

/** One entry of a region file. Unknown fields are kept and ignored. */
export const CatalogSource = z.looseObject({
  name: z.string(),
  type: z.string(),
  url: z.string().optional(),
  "url-override": z.string().optional(),
  "mdb-id": z.string().optional(),
  "transitland-atlas-id": z.string().optional(),
  function: z.string().optional(),
  skip: z.boolean().optional(),
  "skip-reason": z.string().optional(),
  "drop-shapes": z.boolean().optional(),
  "drop-agency-names": z.array(z.string()).optional(),
  license: License.optional(),
});
export type CatalogSource = z.infer<typeof CatalogSource>;

export const CatalogRegion = z.looseObject({
  sources: z.array(CatalogSource),
});

export const CatalogSnapshot = z.object({
  /** Commit of the Transitous repository. */
  commit: z.string().regex(/^[0-9a-f]{40}$/),
  fetchedAt: z.string().min(1),
  /** Region file name without `.json`, for example `lu` or `us-ca`. */
  regions: z.record(z.string(), CatalogRegion),
});
export type CatalogSnapshot = z.infer<typeof CatalogSnapshot>;

const snapshotKey = (commit: string) => `sources/transitous/${commit}.json`;
const LATEST_KEY = "sources/transitous/latest.json";

function field(bytes: Uint8Array, start: number, length: number): string {
  const slice = bytes.subarray(start, start + length);
  const end = slice.indexOf(0);
  return new TextDecoder().decode(end === -1 ? slice : slice.subarray(0, end));
}

/** Regular files of a (decompressed) tar archive. */
export function* tarFiles(
  bytes: Uint8Array,
): Generator<{ name: string; data: Uint8Array }> {
  let p = 0;
  while (p + 512 <= bytes.length) {
    const header = bytes.subarray(p, p + 512);
    if (header.every((b) => b === 0)) return;
    const name = field(header, 0, 100);
    const prefix = field(header, 345, 155);
    const size = parseInt(field(header, 124, 12).trim() || "0", 8);
    const type = String.fromCharCode(header[156]!);
    p += 512;
    if (type === "0" || type === "\0") {
      yield {
        name: prefix === "" ? name : `${prefix}/${name}`,
        data: bytes.subarray(p, p + size),
      };
    }
    p += Math.ceil(size / 512) * 512;
  }
}

/** The region files of a repository tarball, parsed. Files that don't parse are left out. */
export function regionsFromTar(
  tar: Uint8Array,
): Record<string, z.infer<typeof CatalogRegion>> {
  const regions: Record<string, z.infer<typeof CatalogRegion>> = {};
  const decoder = new TextDecoder();
  for (const { name, data } of tarFiles(tar)) {
    const m = /^[^/]+\/feeds\/([a-z0-9-]+)\.json$/.exec(name);
    if (!m) continue;
    try {
      const parsed = CatalogRegion.safeParse(JSON.parse(decoder.decode(data)));
      if (parsed.success) regions[m[1]!] = parsed.data;
    } catch {
      // A broken region file must not take the others down.
    }
  }
  return regions;
}

async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(
    new DecompressionStream("gzip"),
  );
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

const CLIENT = { "user-agent": "jetlag-map-pipeline" };

/**
 * Pulls the region files of a commit (the newest, without `commit`) from
 * GitHub and stores the snapshot. This is the one place that talks to the
 * Transitous repository; it fetches no feeds.
 */
export async function syncCatalog(
  store: ObjectStore,
  now: () => Temporal.Instant,
  fetchFn: typeof fetch = fetch,
  commit?: string,
): Promise<CatalogSnapshot> {
  const unavailable = (cause?: unknown) =>
    new BuildFailure("source.unavailable", { source: "catalog" }, { cause });
  try {
    if (commit === undefined) {
      const response = await fetchFn(
        `https://api.github.com/repos/${REPO}/commits/main`,
        { headers: { ...CLIENT, accept: "application/vnd.github+json" } },
      );
      if (!response.ok) throw unavailable(response.status);
      commit = ((await response.json()) as { sha?: string }).sha;
      if (!commit || !/^[0-9a-f]{40}$/.test(commit)) throw unavailable();
    }
    const response = await fetchFn(
      `https://codeload.github.com/${REPO}/tar.gz/${commit}`,
      { headers: CLIENT },
    );
    if (!response.ok) throw unavailable(response.status);
    const tar = await gunzip(new Uint8Array(await response.arrayBuffer()));
    const snapshot = CatalogSnapshot.parse({
      commit,
      fetchedAt: now().toString(),
      regions: regionsFromTar(tar),
    });
    const bytes = new TextEncoder().encode(canonicalJson(snapshot));
    await store.putBytes(snapshotKey(commit), bytes, "application/json");
    await store.putBytes(
      LATEST_KEY,
      new TextEncoder().encode(JSON.stringify({ commit })),
      "application/json",
    );
    return snapshot;
  } catch (error) {
    if (error instanceof BuildFailure) throw error;
    throw unavailable(error);
  }
}

async function readSnapshot(
  store: ObjectStore,
  key: string,
): Promise<CatalogSnapshot | null> {
  const bytes = await store.get(key);
  if (!bytes) return null;
  return CatalogSnapshot.parse(JSON.parse(new TextDecoder().decode(bytes)));
}

/**
 * The snapshot for `commit`, or the newest one in the store. A missing
 * snapshot is synced on demand, which is what a first build in a fresh
 * environment needs; nightly `catalog-sync` keeps the newest one current.
 */
export async function loadCatalog(
  store: ObjectStore,
  now: () => Temporal.Instant,
  options: { commit?: string; fetchFn?: typeof fetch },
): Promise<CatalogSnapshot> {
  let commit = options.commit;
  if (commit === undefined) {
    const latest = await store.get(LATEST_KEY);
    if (latest) {
      commit = (JSON.parse(new TextDecoder().decode(latest)) as {
        commit: string;
      }).commit;
    }
  }
  if (commit !== undefined) {
    const found = await readSnapshot(store, snapshotKey(commit));
    if (found) return found;
  }
  return await syncCatalog(store, now, options.fetchFn, commit);
}
