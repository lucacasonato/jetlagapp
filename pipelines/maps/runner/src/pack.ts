import { createHash } from "node:crypto";
import {
  buildPackManifest,
  chunkedFileIds,
  computePackDelta,
  encodePackDelta,
  encodePackManifest,
  type MapManifest,
  type MapVersionId,
  PACK_CHUNK_BYTES,
  PackManifest,
  type PublishedFile,
  sha256Hex,
} from "@jetlag/geo/format";
import type { ObjectStore } from "./store.ts";

/** `maps/pm/...` is `{bucket}/{key}`; the store is bound to the bucket. */
const keyOf = (path: string): string => path.slice(path.indexOf("/") + 1);

// The pack step (02 §2.4 `pack`, §7.4): after a version is published, list
// its files as an offline pack with sizes and hashes, and, when the version
// replaces another, the delta from that version's pack. Both are
// content-addressed objects next to the map manifest. The step is idempotent:
// it reads back what is there and writes only what is missing.

export interface PackOptions {
  store: ObjectStore;
  /** Scratch directory for files that have to be fetched to be hashed. */
  work: string;
  mapVersionId: MapVersionId;
  manifest: MapManifest;
  manifestFile: PublishedFile;
  /** Local copies of large files by manifest file id, so they aren't downloaded again. */
  localFiles?: ReadonlyMap<string, string>;
  /** The version this one replaces; its delta is published if its pack exists. */
  previousVersion?: MapVersionId;
  progress: (code: string, count?: number) => void;
}

export interface PackResult {
  pack: PublishedFile & { manifest: PackManifest };
  delta?: PublishedFile & { from: MapVersionId; downloadBytes: number };
  /** Nothing had to be written. */
  cached: boolean;
}

/** SHA-256 of each `PACK_CHUNK_BYTES` piece of a file, in order. */
export async function hashChunks(path: string): Promise<string[]> {
  const file = await Deno.open(path, { read: true });
  const hashes: string[] = [];
  try {
    const buffer = new Uint8Array(PACK_CHUNK_BYTES);
    while (true) {
      let filled = 0;
      while (filled < buffer.byteLength) {
        const read = await file.read(buffer.subarray(filled));
        if (read === null) break;
        filled += read;
      }
      if (filled === 0) break;
      hashes.push(
        createHash("sha256").update(buffer.subarray(0, filled)).digest("hex"),
      );
      if (filled < buffer.byteLength) break;
    }
  } finally {
    file.close();
  }
  return hashes;
}

/** The pack manifest stored for a version, if there is a valid one. */
export async function findPack(
  store: ObjectStore,
  mapVersionId: MapVersionId,
): Promise<(PublishedFile & { manifest: PackManifest }) | null> {
  for (const object of await store.list(`pm/${mapVersionId}/`)) {
    const match = /\/([0-9a-f]{64})\.pack\.json$/.exec(object.key);
    if (!match) continue;
    const bytes = await store.get(object.key);
    if (!bytes || await sha256Hex(bytes) !== match[1]) continue;
    const parsed = PackManifest.safeParse(
      JSON.parse(new TextDecoder().decode(bytes)),
    );
    if (!parsed.success || parsed.data.mapVersionId !== mapVersionId) continue;
    return {
      path: `maps/${object.key}`,
      sha256: match[1]!,
      bytes: bytes.byteLength,
      manifest: parsed.data,
    };
  }
  return null;
}

async function putOnce(
  store: ObjectStore,
  file: PublishedFile & { data: Uint8Array },
): Promise<boolean> {
  const key = keyOf(file.path);
  if ((await store.head(key))?.size === file.bytes) return false;
  await store.putBytes(key, file.data, "application/json");
  return true;
}

export async function runPack(options: PackOptions): Promise<PackResult> {
  const { store, manifest, progress } = options;
  let wrote = false;

  let pack = await findPack(store, options.mapVersionId);
  if (!pack) {
    const chunks: Record<string, string[]> = {};
    let n = 0;
    for (const id of chunkedFileIds(manifest)) {
      const file = manifest.files.find((f) => f.id === id);
      if (!file || file.status !== "present") continue;
      let path = options.localFiles?.get(id);
      let fetched = false;
      if (path === undefined) {
        path = `${options.work}/pack-${n}`;
        if (!await store.downloadTo(keyOf(file.path), path)) {
          throw new Error(`pack: ${id} is missing from the store`);
        }
        fetched = true;
      }
      try {
        chunks[id] = await hashChunks(path);
      } finally {
        if (fetched) await Deno.remove(path).catch(() => {});
      }
      progress("pack.chunks", ++n);
    }
    const built = buildPackManifest(manifest, options.manifestFile, chunks);
    const encoded = await encodePackManifest(built);
    wrote = await putOnce(store, encoded) || wrote;
    pack = {
      path: encoded.path,
      sha256: encoded.sha256,
      bytes: encoded.bytes,
      manifest: built,
    };
    progress("pack.manifest", built.files.length);
  }

  let delta: PackResult["delta"];
  if (
    options.previousVersion !== undefined &&
    options.previousVersion !== options.mapVersionId
  ) {
    const previous = await findPack(store, options.previousVersion);
    if (!previous) {
      progress("pack.no_previous");
    } else {
      const computed = computePackDelta(previous.manifest, pack.manifest);
      const encoded = await encodePackDelta(computed);
      wrote = await putOnce(store, encoded) || wrote;
      delta = {
        path: encoded.path,
        sha256: encoded.sha256,
        bytes: encoded.bytes,
        from: previous.manifest.mapVersionId,
        downloadBytes: computed.sizes.downloadBytes,
      };
      progress("pack.delta", computed.download.length);
    }
  }
  return {
    pack: pack,
    ...(delta ? { delta } : {}),
    cached: !wrote,
  };
}
