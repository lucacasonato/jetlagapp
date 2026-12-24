import { z } from "zod";
import {
  CATEGORY_KEYS,
  NEAR_LAYER_KEYS,
  TRANSIT_MODES,
  VALIDATION_CODES,
} from "./keys.ts";
import {
  InstantString,
  MapVersionId,
  OptionalStringRef,
  PlainDateString,
  QuestionAvailability,
  StableId,
  StringRef,
} from "./primitives.ts";
import { checkBundle } from "./check.ts";

// The map bundle (02 §2.5): everything the clients and the answer engine load
// into memory for one map version.
//
// Encoding (v1): this schema's JSON, canonical key order, gzip. Tables are
// column-oriented: one array per field, all of the table's length, so a table
// of 8,500 stations is a handful of arrays and gzips well. Integers only; there
// are no floats except where a field says so.
//
// - Strings: names and other repeated text live once in `strings`. Fields
//   called `name`, `tz` etc. in a table hold indexes into it. -1 means none.
// - Coordinates: integers in 1e-6 degrees. Station and feature tables keep
//   `lonE6` / `latE6` delta-encoded (first value absolute). Rings and shapes
//   are `PackedCoords`: [lon0, lat0, dLon1, dLat1, ...].
// - Distances: integer centimetres. Elevations: integer decimetres.

const Int = z.int();
const Idx = z.int().min(-1);

/** [lon0, lat0, dLon1, dLat1, ...] in 1e-6 degrees. */
export const PackedCoords = z.array(Int).refine((a) => a.length % 2 === 0, {
  message: "packed coordinates need an even length",
});
export type PackedCoords = z.infer<typeof PackedCoords>;

/** Rings of one polygon, outer ring first. Rings are open (the first point is not repeated). */
export const PackedPolygon = z.object({
  rings: z.array(PackedCoords).min(1).refine(
    (rings) => rings.every((r) => r.length >= 6),
    { message: "a ring needs at least 3 points" },
  ),
});
export type PackedPolygon = z.infer<typeof PackedPolygon>;

export const MultiPolygonE6 = z.array(PackedPolygon).min(1);

const BBoxE6 = z.tuple([Int, Int, Int, Int]); // minLon, minLat, maxLon, maxLat

// ---- Stations, lines, patterns (02 §1.6, §2.9) ----

/** Curated, hiding-eligible stations. Order is stable and spatially coherent. */
export const StationTable = z.object({
  id: z.array(StableId),
  /** Curated display name. */
  name: z.array(StringRef),
  /** Grapheme count of the curated name (spaces and hyphens included). */
  nameLength: z.array(z.int().min(1)),
  lonE6: z.array(Int),
  latE6: z.array(Int),
  /** IANA time zone id. */
  tz: z.array(StringRef),
  /** Index of the parent station, or -1. */
  parent: z.array(Idx),
  /** Bitmask over `TRANSIT_MODES`. */
  modes: z.array(z.int().min(0).max((1 << TRANSIT_MODES.length) - 1)),
});
export type StationTable = z.infer<typeof StationTable>;

export const LineTable = z.object({
  id: z.array(StableId),
  name: z.array(StringRef),
  /** 0xRRGGBB. */
  color: z.array(z.int().min(0).max(0xffffff)),
  /** Index into `TRANSIT_MODES`. */
  mode: z.array(z.int().min(0).max(TRANSIT_MODES.length - 1)),
});
export type LineTable = z.infer<typeof LineTable>;

/**
 * One entry per stop pattern: a distinct ordered stop sequence of a line and
 * direction. Pass-through entries are kept with `stops` flag 0.
 */
export const PatternTable = z.object({
  /** Index into `lines`. */
  line: z.array(z.int().min(0)),
  headsign: z.array(OptionalStringRef),
  /** Ordered station indexes. */
  station: z.array(z.array(z.int().min(0)).min(2)),
  /** Same length as `station`: '1' = the service stops, '0' = passes through. */
  stops: z.array(z.string().regex(/^[01]+$/)),
  /** Simplified shape (5 m), `PackedCoords`. */
  shape: z.array(PackedCoords),
  source: z.array(z.enum(["gtfs", "osm"])),
  /** Timetable fields; null for OSM-only patterns. */
  tripCount: z.array(z.int().min(0).nullable()),
  /** Bit 0 = Monday ... bit 6 = Sunday. */
  weekdayMask: z.array(z.int().min(0).max(127).nullable()),
  serviceStart: z.array(PlainDateString.nullable()),
  serviceEnd: z.array(PlainDateString.nullable()),
});
export type PatternTable = z.infer<typeof PatternTable>;

// ---- Curated point features (02 §1.9) ----

export const FeatureTable = z.object({
  id: z.array(StableId),
  name: z.array(OptionalStringRef),
  lonE6: z.array(Int),
  latE6: z.array(Int),
  /** `opening_hours` string, or -1. */
  openingHours: z.array(OptionalStringRef),
  /** IANA zone, or -1 for the map's primary time zone. */
  tz: z.array(OptionalStringRef),
  /** Provenance ref such as "osm:n123", "wikidata:Q42" or "manual". */
  provenance: z.array(StringRef),
});
export type FeatureTable = z.infer<typeof FeatureTable>;

export const CategoryEntry = z.object({
  key: z.enum(CATEGORY_KEYS),
  enabled: z.boolean(),
  /** Content key of the default definition text (V2-6). */
  definitionKey: z.string().min(1),
  /** Author-written addition (user content, stored as is). */
  authorDefinition: z.string().optional(),
  options: z.record(z.string(), z.union([z.boolean(), z.number()])),
  /** Present for point categories only. */
  features: FeatureTable.optional(),
});
export type CategoryEntry = z.infer<typeof CategoryEntry>;

// ---- Per-station feature index (02 §2.5) ----

const NearestColumns = z.object({
  /** Distance from the station to the nearest feature, cm. -1 = layer empty. */
  dCm: z.array(Idx),
  /** Feature id, as string-table index. -1 = layer empty. */
  feature: z.array(Idx),
});

const NearColumns = z.object({
  /** CSR offsets, length stationCount + 1. */
  start: z.array(z.int().min(0)),
  feature: z.array(StringRef),
  /** Signed distance in cm, negative = inside. */
  dCm: z.array(Int),
});

export const FeatureIndex = z.object({
  /** Layer key -> nearest feature per station. `metro_line:<lineId>` keys allowed. */
  nearest: z.record(z.string(), NearestColumns),
  /** Features within R_MAX (1.5 km) per station, for the polygon layers. */
  near: z.record(z.enum(NEAR_LAYER_KEYS), NearColumns),
  elev: z.object({
    /** Supported radii in metres, exact values of the unit sets. */
    radiiM: z.array(z.number().positive()).min(1),
    /** Ground elevation at the station, dm. */
    centerDm: z.array(Int),
    /** [radiusIndex][stationIndex]: min of abs(elevation) over the disk, dm. */
    minAbsDm: z.array(z.array(z.int().min(0))),
    maxAbsDm: z.array(z.array(z.int().min(0))),
  }),
});
export type FeatureIndex = z.infer<typeof FeatureIndex>;

// ---- Rules page data, validation, attribution (02 §1.11, §1.14, §2.7) ----

export const ValidationEntry = z.object({
  code: z.enum(VALIDATION_CODES),
  severity: z.enum(["error", "warning", "info"]),
  params: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
  featureRefs: z.array(StableId),
  fix: z.string().min(1).optional(),
});
export type ValidationEntry = z.infer<typeof ValidationEntry>;

export const AttributionEntry = z.object({
  id: z.string().min(1),
  kind: z.enum(["osm", "basemap", "feed", "dem", "other"]),
  text: z.string().min(1),
  url: z.string().min(1).optional(),
  license: z.string().min(1).optional(),
});
export type AttributionEntry = z.infer<typeof AttributionEntry>;

export const DivisionEntry = z.object({
  level: z.int().min(1).max(4),
  /** False when the author marked the level "not applicable". */
  applicable: z.boolean(),
  /** Author's name for the level ("canton"), as string-table index. */
  name: OptionalStringRef,
  /** Share of the land inside the border covered by this level, 0..100. Sea does not count. */
  coveragePct: z.number().min(0).max(100),
});

export const ExclusionZone = z.object({
  id: StableId,
  name: OptionalStringRef,
  polygons: MultiPolygonE6,
  /** Time windows in which the zone applies; omitted = always. */
  windows: z.array(z.object({ start: InstantString, end: InstantString }))
    .optional(),
});

export const DeckRecommendation = z.object({
  /** Card id from the deck catalog (01). */
  card: z.string().min(1),
  /** Validation code that caused it. */
  reason: z.enum(VALIDATION_CODES),
});
export type DeckRecommendation = z.infer<typeof DeckRecommendation>;

export const RulesPageData = z.object({
  /** Author's intro text (user content). */
  intro: z.string(),
  versionNumber: z.int().min(1),
  publishedAt: InstantString,
  changelog: z.string(),
  featuresInExclusionsCount: z.boolean(),
  anchorMode: z.enum(["station", "street_terminus"]),
  recommendedSize: z.enum(["S", "M", "L"]).optional(),
});

export const BundleStats = z.object({
  stationCount: z.int().min(0),
  areaM2: z.number().nonnegative(),
  featureCounts: z.record(z.enum(CATEGORY_KEYS), z.int().min(0)),
});

// ---- The bundle ----

export const BUNDLE_FORMAT = "jetlag.map-bundle";
export const BUNDLE_FORMAT_VERSION = 1;

const MapBundleShape = z.object({
  format: z.literal(BUNDLE_FORMAT),
  formatVersion: z.literal(BUNDLE_FORMAT_VERSION),
  mapVersionId: MapVersionId,
  pipelineVersion: z.string().min(1),
  geoAlgoVersion: z.string().min(1),
  /** IANA zone id of the map. */
  primaryTimeZone: z.string().min(1),
  bbox: BBoxE6,
  strings: z.array(z.string()),
  border: z.object({
    polygons: MultiPolygonE6,
    areaM2: z.number().positive(),
  }),
  exclusions: z.array(ExclusionZone),
  divisions: z.array(DivisionEntry).length(4),
  stations: StationTable,
  lines: LineTable,
  patterns: PatternTable,
  categories: z.array(CategoryEntry),
  featureIndex: FeatureIndex,
  questionAvailability: z.record(z.string().min(1), QuestionAvailability),
  validation: z.array(ValidationEntry),
  deckRecommendations: z.array(DeckRecommendation),
  rules: RulesPageData,
  attribution: z.array(AttributionEntry).min(1),
  stats: BundleStats,
});

export const MapBundle = MapBundleShape.superRefine((bundle, ctx) => {
  for (const issue of checkBundle(bundle)) {
    ctx.addIssue({ code: "custom", message: issue.message, path: issue.path });
  }
});
export type MapBundle = z.infer<typeof MapBundleShape>;

export function parseMapBundle(input: unknown): MapBundle {
  return MapBundle.parse(input);
}
