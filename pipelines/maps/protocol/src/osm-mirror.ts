// Our copy of the OSM planet (02 §2.2.1). The `osm-mirror` job keeps the
// planet up to date with the daily diffs, filters it to the tags the
// pipeline reads and cuts the result into pieces of a quadtree. Builds read
// the pieces their border's frame touches; the api reads the manifest to
// say how much a build downloads. Everything sits in the maps bucket:
//
//   osm/current.json                      the version builds use (`MirrorCurrent`)
//   osm/planet/{seq}/planet.osm.pbf       the full planet at day sequence {seq}
//   osm/filtered/{seq}/filtered.osm.pbf   the planet, filtered
//   osm/pieces/{seq}/manifest.json        the pieces (`PiecesManifest`)
//   osm/pieces/{seq}/{z}-{x}-{y}.osm.pbf  one piece
import { z } from "zod";

/** The `region` of a build that reads our copy of the planet. */
export const MIRROR_REGION = "planet";

/** Keys of the mirror in the maps bucket (relative to the bucket). */
export const mirrorKeys = {
  current: "osm/current.json",
  planet: (seq: number) => `osm/planet/${seq}/planet.osm.pbf`,
  filtered: (seq: number) => `osm/filtered/${seq}/filtered.osm.pbf`,
  manifest: (seq: number) => `osm/pieces/${seq}/manifest.json`,
  piece: (seq: number, id: string) =>
    `osm/pieces/${seq}/${id.replaceAll("/", "-")}.osm.pbf`,
};

/** The prefixes that hold one directory per sequence, pruned together. */
export const MIRROR_VERSIONED_PREFIXES = [
  "osm/planet/",
  "osm/filtered/",
  "osm/pieces/",
] as const;

const Sha256 = z.string().regex(/^[0-9a-f]{64}$/);
const Instant = z.string().regex(
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/,
);
const lon = z.number().min(-180).max(180);
const lat = z.number().min(-90).max(90);

/** One piece: an `osmium extract` (smart) of the filtered planet to a tile. */
export const MirrorPiece = z.object({
  /** Tile `z/x/y` (slippy map numbering). */
  id: z.string().regex(/^\d{1,2}\/\d+\/\d+$/),
  /** `[minLon, minLat, maxLon, maxLat]`; the edge rows reach the poles. */
  bbox: z.tuple([lon, lat, lon, lat]),
  key: z.string().min(1),
  bytes: z.int().min(0),
  sha256: Sha256,
});
export type MirrorPiece = z.infer<typeof MirrorPiece>;

export const PiecesManifest = z.object({
  format: z.literal(1),
  /** Day replication sequence the planet was at. */
  sequence: z.int().min(0),
  /** When the data was valid (the state's timestamp). */
  timestamp: Instant,
  createdAt: Instant,
  /** SHA-256 of the filter expressions (`MIRROR_FILTER`), one per line. */
  filterSha256: Sha256,
  /** Relation types every piece keeps whole. */
  completeRelations: z.array(z.string().min(1)),
  pieces: z.array(MirrorPiece),
});
export type PiecesManifest = z.infer<typeof PiecesManifest>;

const StoredFile = z.object({
  key: z.string().min(1),
  bytes: z.int().min(0),
  sha256: Sha256.optional(),
});

/** `osm/current.json`: the newest complete version. Written last. */
export const MirrorCurrent = z.object({
  format: z.literal(1),
  sequence: z.int().min(0),
  timestamp: Instant,
  updatedAt: Instant,
  planet: StoredFile.optional(),
  filtered: StoredFile,
  manifest: StoredFile,
  pieceCount: z.int().min(0),
  piecesBytes: z.int().min(0),
});
export type MirrorCurrent = z.infer<typeof MirrorCurrent>;

type Box = readonly [number, number, number, number];

function intersects(a: Box, b: Box): boolean {
  return a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];
}

/**
 * The pieces a box touches, in manifest order. The pieces are the leaves of
 * a quadtree, so they never overlap and together cover every place with data.
 */
export function selectPieces(
  manifest: Pick<PiecesManifest, "pieces">,
  box: Box,
): MirrorPiece[] {
  return manifest.pieces.filter((p) => intersects(p.bbox, box));
}

/**
 * The frame a build reads: the border's box plus this much on every side
 * (the pipeline's `COAST_FRAME_M`). The api uses it to say how much a build
 * downloads.
 */
export const MIRROR_FRAME_M = 50_000;

/** `bbox` widened by `metres` on every side, clamped to the world. */
export function widenBox(bbox: Box, metres: number): Box {
  const dLat = metres / 111_320;
  const maxAbsLat = Math.min(
    89.9,
    Math.max(Math.abs(bbox[1]), Math.abs(bbox[3])) + dLat,
  );
  const dLon = metres / (111_320 * Math.cos((maxAbsLat * Math.PI) / 180));
  return [
    Math.max(-180, bbox[0] - dLon),
    Math.max(-90, bbox[1] - dLat),
    Math.min(180, bbox[2] + dLon),
    Math.min(90, bbox[3] + dLat),
  ];
}
