// Compares two builds of the same map: one from a Geofabrik extract, one
// from the mirror's pieces. The two have different version ids (the region
// and the snapshot are part of it), so files that name the version differ by
// that name; every other file must be the same, byte for byte.
import { MapManifest } from "@jetlag/geo/format";
import { objectKey } from "../build.ts";
import type { ObjectStore } from "../store.ts";

export interface BuildComparison {
  /** Files with the same bytes. */
  same: string[];
  /** Files that are the same once the version id (and snapshot) are swapped. */
  sameButVersion: string[];
  /** Files that differ otherwise. */
  differ: string[];
  /** Fields of the source snapshot that differ. */
  snapshot: string[];
}

async function gunzipMaybe(bytes: Uint8Array): Promise<Uint8Array> {
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return bytes;
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(
    new DecompressionStream("gzip"),
  );
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Reads `pm/.../*.manifest.json` of a build (`maps/pm/...` path or key). */
async function manifestOf(
  store: ObjectStore,
  path: string,
): Promise<MapManifest> {
  const bytes = await store.get(objectKey(path));
  if (!bytes) throw new Error(`no manifest at ${path}`);
  return MapManifest.parse(JSON.parse(new TextDecoder().decode(bytes)));
}

/**
 * Compares the builds whose manifests are at `a` and `b`. `swap` lists the
 * strings of b that stand for strings of a (its version id, region and
 * snapshot fields).
 */
export async function compareBuilds(
  storeA: ObjectStore,
  a: string,
  storeB: ObjectStore,
  b: string,
): Promise<BuildComparison> {
  const ma = await manifestOf(storeA, a);
  const mb = await manifestOf(storeB, b);
  const swaps: [string, string][] = [[mb.mapVersionId, ma.mapVersionId]];
  const sa = ma.sourceSnapshot as Record<string, unknown>;
  const sb = mb.sourceSnapshot as Record<string, unknown>;
  const out: BuildComparison = {
    same: [],
    sameButVersion: [],
    differ: [],
    snapshot: [...new Set([...Object.keys(sa), ...Object.keys(sb)])].filter(
      (k) => JSON.stringify(sa[k]) !== JSON.stringify(sb[k]),
    ).sort(),
  };
  const byId = new Map(mb.files.map((f) => [f.id, f]));
  for (const fa of ma.files) {
    const fb = byId.get(fa.id);
    byId.delete(fa.id);
    if (fb === undefined) {
      out.differ.push(`${fa.id} (only in a)`);
      continue;
    }
    if (fa.status !== "present" || fb.status !== "present") {
      (fa.status === fb.status ? out.same : out.differ).push(fa.id);
      continue;
    }
    if (fa.sha256 === fb.sha256) {
      out.same.push(fa.id);
      continue;
    }
    const xa = await storeA.get(objectKey(fa.path));
    const xb = await storeB.get(objectKey(fb.path));
    if (!xa || !xb) {
      out.differ.push(`${fa.id} (missing)`);
      continue;
    }
    const ta = new TextDecoder().decode(await gunzipMaybe(xa));
    let tb = new TextDecoder().decode(await gunzipMaybe(xb));
    for (const [from, to] of swaps) tb = tb.replaceAll(from, to);
    // The snapshot of a mirror build also names the sequence.
    tb = tb.replace(/"osmSequence":\d+,/g, "");
    (ta === tb ? out.sameButVersion : out.differ).push(fa.id);
  }
  for (const id of byId.keys()) out.differ.push(`${id} (only in b)`);
  return out;
}
