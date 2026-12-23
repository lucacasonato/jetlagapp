import { z } from "zod";
import {
  artifactKey,
  canonicalJson,
  parseArtifactKey,
  sha256Hex,
} from "./hash.ts";
import type { MapManifest } from "./manifest.ts";
import { MapVersionId, Sha256Hex } from "./primitives.ts";

// The offline pack of one map version (02 §7.4, 05 §4.6.6) and the delta
// between two packs. A pack manifest lists every file a device downloads, with
// its content hash, size and (for large files) per-chunk hashes. A delta names
// what a device that holds an older pack still needs. Both are plain data,
// published next to the map manifest as content-addressed files.

export const PACK_FORMAT = "jetlag.map-pack";
export const PACK_FORMAT_VERSION = 1;
export const PACK_DELTA_FORMAT = "jetlag.map-pack-delta";
export const PACK_DELTA_FORMAT_VERSION = 1;

/** Files larger than this get one hash per chunk, so a download can resume and verify per chunk. */
export const PACK_CHUNK_BYTES = 8 * 1024 * 1024;

const PackFileRole = z.enum([
  "manifest",
  "bundle",
  "layer",
  "streets",
  "overlay_tiles",
  "dem",
  "geo_index",
  "basemap",
]);

const PACK_ROLE_EXT = {
  manifest: "manifest.json",
  bundle: "json.gz",
  layer: "fgb",
  streets: "fgb",
  overlay_tiles: "pmtiles",
  dem: "pmtiles",
  geo_index: "bin",
  basemap: "pmtiles",
} as const;

export const PackFile = z.object({
  /** The id the map manifest uses ("bundle", "layer:coastline", ...); "manifest" for the map manifest itself. */
  id: z.string().min(1),
  /** Game data is required before a player is ready; the basemap is optional by room setting. */
  part: z.enum(["gameData", "basemap"]),
  role: PackFileRole,
  /** Object-store key `maps/pm/{mapVersionId}/{sha256}.{ext}`. */
  path: z.string().min(1),
  sha256: Sha256Hex,
  bytes: z.int().min(0),
  /** Only files larger than `PACK_CHUNK_BYTES`: the last chunk is the short one. */
  chunk: z.object({
    bytes: z.int().min(1),
    sha256: z.array(Sha256Hex).min(1),
  }).optional(),
});
export type PackFile = z.infer<typeof PackFile>;

export const PackSizes = z.object({
  gameDataBytes: z.int().min(0),
  basemapBytes: z.int().min(0),
  /** Game data plus basemap: what a full download transfers. */
  totalBytes: z.int().min(0),
});
export type PackSizes = z.infer<typeof PackSizes>;

function sizesOf(files: readonly PackFile[]): PackSizes {
  let gameDataBytes = 0;
  let basemapBytes = 0;
  // Two ids with the same bytes share a path and are downloaded once.
  const seen = new Set<string>();
  for (const f of files) {
    if (seen.has(f.path)) continue;
    seen.add(f.path);
    if (f.part === "gameData") gameDataBytes += f.bytes;
    else basemapBytes += f.bytes;
  }
  return {
    gameDataBytes,
    basemapBytes,
    totalBytes: gameDataBytes + basemapBytes,
  };
}

export const PackManifest = z.object({
  format: z.literal(PACK_FORMAT),
  formatVersion: z.literal(PACK_FORMAT_VERSION),
  mapVersionId: MapVersionId,
  sizes: PackSizes,
  files: z.array(PackFile).min(1),
}).superRefine((p, ctx) => {
  const ids = new Set<string>();
  let manifests = 0;
  let bundles = 0;
  p.files.forEach((f, i) => {
    if (ids.has(f.id)) {
      ctx.addIssue({
        code: "custom",
        path: ["files", i, "id"],
        message: "duplicate file id",
      });
    }
    ids.add(f.id);
    if (f.role === "manifest") manifests++;
    if (f.role === "bundle") bundles++;
    const key = parseArtifactKey(f.path);
    if (
      !key || key.mapVersionId !== p.mapVersionId || key.sha256 !== f.sha256 ||
      key.ext !== PACK_ROLE_EXT[f.role]
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["files", i, "path"],
        message:
          "path must be maps/pm/{mapVersionId}/{sha256}.{ext} for this file",
      });
    }
    if (
      f.chunk && f.chunk.sha256.length !== Math.ceil(f.bytes / f.chunk.bytes)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["files", i, "chunk"],
        message: "needs one hash per chunk",
      });
    }
  });
  if (manifests !== 1 || bundles !== 1) {
    ctx.addIssue({
      code: "custom",
      path: ["files"],
      message: "exactly one map manifest and one bundle are required",
    });
  }
  const sizes = sizesOf(p.files);
  if (
    sizes.gameDataBytes !== p.sizes.gameDataBytes ||
    sizes.basemapBytes !== p.sizes.basemapBytes ||
    sizes.totalBytes !== p.sizes.totalBytes
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["sizes"],
      message: "must equal the sum of the files",
    });
  }
});
export type PackManifest = z.infer<typeof PackManifest>;

/** A published, content-addressed file: its key, hash and size. */
export interface PublishedFile {
  path: string;
  sha256: string;
  bytes: number;
}

/** Ids of the files that need per-chunk hashes: present and larger than `PACK_CHUNK_BYTES`. */
export function chunkedFileIds(manifest: MapManifest): string[] {
  return manifest.files
    .filter((f) => f.status === "present" && f.bytes > PACK_CHUNK_BYTES)
    .map((f) => f.id);
}

/**
 * The pack of a map version: every present file of its manifest plus the
 * manifest itself. `chunks` holds the per-chunk hashes of the files named by
 * `chunkedFileIds`, by file id. Files the manifest declares absent are not in
 * the pack.
 */
export function buildPackManifest(
  manifest: MapManifest,
  manifestFile: PublishedFile,
  chunks: Readonly<Record<string, readonly string[]>> = {},
): PackManifest {
  const files: PackFile[] = [{
    id: "manifest",
    part: "gameData",
    role: "manifest",
    ...manifestFile,
  }];
  for (const f of manifest.files) {
    if (f.status !== "present") continue;
    files.push({
      id: f.id,
      part: f.part,
      role: f.role,
      path: f.path,
      sha256: f.sha256,
      bytes: f.bytes,
      ...(f.bytes > PACK_CHUNK_BYTES
        ? {
          chunk: {
            bytes: PACK_CHUNK_BYTES,
            sha256: [...(chunks[f.id] ?? [])],
          },
        }
        : {}),
    });
  }
  return PackManifest.parse({
    format: PACK_FORMAT,
    formatVersion: PACK_FORMAT_VERSION,
    mapVersionId: manifest.mapVersionId,
    sizes: sizesOf(files),
    files,
  });
}

/** What a device that holds `from` still needs for `to`, matched by content hash. */
export const PackDelta = z.object({
  format: z.literal(PACK_DELTA_FORMAT),
  formatVersion: z.literal(PACK_DELTA_FORMAT_VERSION),
  from: MapVersionId,
  to: MapVersionId,
  /** Files of `to` that the device does not have: download these. */
  download: z.array(PackFile),
  /** Files of `to` whose bytes the device has already, as `fromId` of the old pack: keep and re-register. */
  reuse: z.array(z.object({
    id: z.string().min(1),
    fromId: z.string().min(1),
    path: z.string().min(1),
    sha256: Sha256Hex,
    bytes: z.int().min(0),
  })),
  /** Files of `from` that `to` doesn't use: delete once the new pack is complete. */
  remove: z.array(z.object({
    id: z.string().min(1),
    sha256: Sha256Hex,
    bytes: z.int().min(0),
  })),
  sizes: z.object({
    downloadBytes: z.int().min(0),
    gameDataDownloadBytes: z.int().min(0),
    basemapDownloadBytes: z.int().min(0),
    reuseBytes: z.int().min(0),
    removeBytes: z.int().min(0),
    /** A full download of `to`, for comparison. */
    fullBytes: z.int().min(0),
  }),
});
export type PackDelta = z.infer<typeof PackDelta>;

/**
 * The delta from one pack to another. A pure function of the two manifests:
 * a client can compute it for any two packs it has manifests of, so the
 * published file only saves it fetching the old manifest.
 */
export function computePackDelta(
  from: PackManifest,
  to: PackManifest,
): PackDelta {
  const held = new Map<string, PackFile>();
  for (const f of from.files) if (!held.has(f.sha256)) held.set(f.sha256, f);
  const wanted = new Set(to.files.map((f) => f.sha256));

  const download: PackFile[] = [];
  const reuse: PackDelta["reuse"] = [];
  const downloadPaths = new Set<string>();
  const reusedHashes = new Set<string>();
  let reuseBytes = 0;
  for (const f of to.files) {
    const have = held.get(f.sha256);
    if (have) {
      reuse.push({
        id: f.id,
        fromId: have.id,
        path: f.path,
        sha256: f.sha256,
        bytes: f.bytes,
      });
      if (!reusedHashes.has(f.sha256)) {
        reusedHashes.add(f.sha256);
        reuseBytes += f.bytes;
      }
    } else if (!downloadPaths.has(f.path)) {
      downloadPaths.add(f.path);
      download.push(f);
    }
  }
  const remove: PackDelta["remove"] = [];
  const removed = new Set<string>();
  for (const f of from.files) {
    if (wanted.has(f.sha256) || removed.has(f.sha256)) continue;
    removed.add(f.sha256);
    remove.push({ id: f.id, sha256: f.sha256, bytes: f.bytes });
  }
  const downloaded = sizesOf(download);
  return PackDelta.parse({
    format: PACK_DELTA_FORMAT,
    formatVersion: PACK_DELTA_FORMAT_VERSION,
    from: from.mapVersionId,
    to: to.mapVersionId,
    download,
    reuse,
    remove,
    sizes: {
      downloadBytes: downloaded.totalBytes,
      gameDataDownloadBytes: downloaded.gameDataBytes,
      basemapDownloadBytes: downloaded.basemapBytes,
      reuseBytes,
      removeBytes: remove.reduce((n, r) => n + r.bytes, 0),
      fullBytes: to.sizes.totalBytes,
    },
  });
}

async function encode(
  value: unknown,
  mapVersionId: string,
  ext: string,
): Promise<PublishedFile & { data: Uint8Array }> {
  const data = new TextEncoder().encode(canonicalJson(value));
  const sha256 = await sha256Hex(data);
  return {
    data,
    sha256,
    bytes: data.byteLength,
    path: artifactKey(mapVersionId, sha256, ext),
  };
}

/** Canonical bytes, hash and object key of a pack manifest. */
export function encodePackManifest(pack: PackManifest) {
  return encode(pack, pack.mapVersionId, "pack.json");
}

/** Canonical bytes, hash and key of a delta, stored under the version it leads to. */
export function encodePackDelta(delta: PackDelta) {
  return encode(delta, delta.to, "delta.json");
}
