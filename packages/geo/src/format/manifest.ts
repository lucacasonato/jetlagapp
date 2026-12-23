import { z } from "zod";
import { canonicalJson, parseArtifactKey, sha256Hex } from "./hash.ts";
import { BundleStats } from "./bundle.ts";
import { LAYER_FILE_KEYS } from "./keys.ts";
import { MapVersionId, Sha256Hex, SourceSnapshot } from "./primitives.ts";

// The manifest of one map version: every artifact with its content hash, size
// and role. It is what the API hands out as the map access manifest and what
// the offline pack is verified against (02 §1.1, §7.4; 05 §3.5).

export const MANIFEST_FORMAT = "jetlag.map-manifest";
export const MANIFEST_FORMAT_VERSION = 1;

const FileCommon = {
  /** Unique within the manifest: "bundle", "layer:coastline", ... */
  id: z.string().min(1),
  /** Offline pack part (02 §7.4). Game data is required before a player is ready. */
  part: z.enum(["gameData", "basemap"]),
};

const PresentFile = z.object({
  ...FileCommon,
  status: z.literal("present"),
  /** Object-store key `maps/pm/{mapVersionId}/{sha256}.{ext}`. */
  path: z.string().min(1),
  sha256: Sha256Hex,
  bytes: z.int().min(0),
  /** For large files: chunk size and one hash per chunk (pack resume, 02 §7.4). */
  chunk: z.object({
    bytes: z.int().min(1),
    sha256: z.array(Sha256Hex).min(1),
  }).optional(),
});

/** Declared in the manifest but not produced (for example by the synthetic generator). */
const AbsentFile = z.object({
  ...FileCommon,
  status: z.literal("absent"),
  reason: z.string().min(1),
});

const FileRole = z.discriminatedUnion("role", [
  z.object({
    role: z.literal("bundle"),
    /** Canonical JSON of `MapBundle`, gzip. */
    encoding: z.literal("json+gzip"),
  }),
  z.object({ role: z.literal("layer"), layer: z.enum(LAYER_FILE_KEYS) }),
  z.object({ role: z.literal("streets") }),
  z.object({ role: z.literal("overlay_tiles") }),
  z.object({ role: z.literal("dem") }),
  /** Server geo engine index; its layout is owned by the geo engine tasks. */
  z.object({ role: z.literal("geo_index") }),
  z.object({
    role: z.literal("basemap"),
    maxZoom: z.int().min(0).max(22),
  }),
]);

export const ManifestFile = z.intersection(
  z.discriminatedUnion("status", [PresentFile, AbsentFile]),
  FileRole,
);
export type ManifestFile = z.infer<typeof ManifestFile>;

const RoleExt = {
  bundle: "json.gz",
  layer: "fgb",
  streets: "fgb",
  overlay_tiles: "pmtiles",
  dem: "pmtiles",
  geo_index: "bin",
  basemap: "pmtiles",
} as const;

export const MapManifest = z.object({
  format: z.literal(MANIFEST_FORMAT),
  formatVersion: z.literal(MANIFEST_FORMAT_VERSION),
  mapVersionId: MapVersionId,
  pipelineVersion: z.string().min(1),
  geoAlgoVersion: z.string().min(1),
  /** Set only for maps made by the synthetic generator. */
  synthetic: z.object({ preset: z.string(), seed: z.string() }).optional(),
  sourceSnapshot: SourceSnapshot,
  stats: BundleStats,
  sizes: z.object({
    /** Sum of the present game-data files. */
    gameDataBytes: z.int().min(0),
    basemapBytesByMaxZoom: z.record(z.string().regex(/^\d+$/), z.int().min(0)),
  }),
  files: z.array(ManifestFile).min(1),
}).superRefine((m, ctx) => {
  const ids = new Set<string>();
  let gameData = 0;
  let bundles = 0;
  m.files.forEach((f, i) => {
    if (ids.has(f.id)) {
      ctx.addIssue({
        code: "custom",
        path: ["files", i, "id"],
        message: "duplicate file id",
      });
    }
    ids.add(f.id);
    if (f.role === "bundle") bundles++;
    if (f.status !== "present") return;
    const key = parseArtifactKey(f.path);
    if (
      !key || key.mapVersionId !== m.mapVersionId || key.sha256 !== f.sha256 ||
      key.ext !== RoleExt[f.role]
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["files", i, "path"],
        message:
          "path must be maps/pm/{mapVersionId}/{sha256}.{ext} for this file",
      });
    }
    if (f.part === "gameData") gameData += f.bytes;
  });
  if (bundles !== 1) {
    ctx.addIssue({
      code: "custom",
      path: ["files"],
      message: "exactly one bundle file is required",
    });
  }
  if (m.sizes.gameDataBytes !== gameData) {
    ctx.addIssue({
      code: "custom",
      path: ["sizes", "gameDataBytes"],
      message: "must equal the sum of present game-data files",
    });
  }
});
export type MapManifest = z.infer<typeof MapManifest>;

export function parseMapManifest(input: unknown): MapManifest {
  return MapManifest.parse(input);
}

/** Hash of the manifest's canonical JSON; used as its own content address. */
export function manifestSha256(manifest: MapManifest): Promise<string> {
  return sha256Hex(canonicalJson(manifest));
}
