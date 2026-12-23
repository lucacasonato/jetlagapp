// Closed key sets of the map format (02 §1.9, §2.5).

/** Categories that ship as point features inside the bundle (02 §1.9). */
export const POINT_CATEGORY_KEYS = [
  "commercial_airport",
  "rail_station",
  "mountain",
  "park",
  "amusement_park",
  "zoo",
  "aquarium",
  "golf_course",
  "museum",
  "movie_theater",
  "hospital",
  "library",
  "foreign_consulate",
  "post_office",
  "any_transit_stop",
  "bridge",
] as const;
export type PointCategoryKey = (typeof POINT_CATEGORY_KEYS)[number];

/** Categories whose exact geometry lives in a layer file, not the bundle. */
export const GEOMETRY_CATEGORY_KEYS = [
  "high_speed_line",
  "body_of_water",
  "coastline",
  "international_border",
  "admin_border_1",
  "admin_border_2",
  "admin_division_1",
  "admin_division_2",
  "admin_division_3",
  "admin_division_4",
  "landmass",
  "metro_line",
  "street",
  "elevation",
  "world_countries",
] as const;
export type GeometryCategoryKey = (typeof GEOMETRY_CATEGORY_KEYS)[number];

export const CATEGORY_KEYS = [
  ...POINT_CATEGORY_KEYS,
  ...GEOMETRY_CATEGORY_KEYS,
] as const;
export type CategoryKey = (typeof CATEGORY_KEYS)[number];

/** Fixed line/area layers that the per-station feature index measures to. */
export const FIXED_LAYER_KEYS = [
  "coastline",
  "international_border",
  "admin_border_1",
  "admin_border_2",
  "high_speed_line",
  "body_of_water",
] as const;
export type FixedLayerKey = (typeof FIXED_LAYER_KEYS)[number];

/** `metro_line:<lineId>`; one entry per metro line of the map. */
export type MetroLayerKey = `metro_line:${string}`;
export type LayerKey = FixedLayerKey | MetroLayerKey;

export const METRO_LAYER_PREFIX = "metro_line:";

export function isLayerKey(value: string): value is LayerKey {
  return (FIXED_LAYER_KEYS as readonly string[]).includes(value) ||
    (value.startsWith(METRO_LAYER_PREFIX) &&
      value.length > METRO_LAYER_PREFIX.length);
}

/** Polygon layers with a signed distance list per station (02 §2.5). */
export const NEAR_LAYER_KEYS = [
  "admin_division_1",
  "admin_division_2",
  "admin_division_3",
  "admin_division_4",
  "landmass",
] as const;
export type NearLayerKey = (typeof NEAR_LAYER_KEYS)[number];

/** Layers that have a FlatGeobuf layer file (02 §2.5, "Layer geometry"). */
export const LAYER_FILE_KEYS = [
  "coastline",
  "international_border",
  "admin_border_1",
  "admin_border_2",
  "admin_division_1",
  "admin_division_2",
  "admin_division_3",
  "admin_division_4",
  "landmass",
  "high_speed_line",
  "body_of_water",
  "metro_line",
  "world_countries",
] as const;
export type LayerFileKey = (typeof LAYER_FILE_KEYS)[number];

/** Transit modes. A station's `modes` is a bitmask over this list. */
export const TRANSIT_MODES = [
  "rail",
  "metro",
  "light_rail",
  "tram",
  "bus",
  "ferry",
  "monorail",
  "funicular",
] as const;
export type TransitMode = (typeof TRANSIT_MODES)[number];

export const VALIDATION_CODES = [
  "BORDER_INVALID",
  "NO_STATIONS",
  "DEM_MISSING",
  "REVIEW_QUEUE_UNRESOLVED",
  "CATEGORY_EMPTY",
  "QUESTION_DISABLED",
  "STATION_NAME_DUPLICATE",
  "STATION_NO_PATTERN",
  "PATTERN_ORDER_SUSPECT",
  "OPENING_HOURS_UNKNOWN",
  "STATION_OUTSIDE_BORDER",
  "STATION_NEAR_BORDER",
  "STATION_IN_EXCLUSION",
  "ZONE_OVERLAPS_EXCLUSION",
  "SIZE_MISMATCH",
  "DENSE_CLUSTER",
  "UNMERGED_DUPLICATES",
  "ADMIN_LEVEL_GAPS",
  "MULTI_TIMEZONE",
  "STALE_SOURCE",
  "ORPHANED_DECISIONS",
  "NO_BRIDGES",
  "NO_STREET_VIEW",
  "NO_COMMERCIAL_AIRPORT",
  "NO_POST_OFFICE",
  "NO_MUSEUM",
  "NO_WATER",
  "ASSERTED_ONLY_CURSE",
] as const;
export type ValidationCode = (typeof VALIDATION_CODES)[number];

/** Coordinates in the bundle are integers in 1e-6 degrees (02 §2.6). */
export const COORD_SCALE = 1_000_000;

/** Cap per point category (02 §2.6). */
export const MAX_FEATURES_PER_CATEGORY = 20_000;
