// Referee-map layer ids shared by the question and card catalogs.

/**
 * Referee-map data that questions and cards read. These are the `CategoryKey` strings of
 * the map format (`@jetlag/geo` format/keys.ts), plus `patterns` for the
 * bundle's stop-pattern table. This package must not import `@jetlag/geo`;
 * a test in `packages/geo` checks that the two stay in step.
 * Every id is used by some question or card (checked in tests).
 */
export const MAP_LAYER_IDS = [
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
  "patterns",
] as const;
export type MapLayerId = (typeof MAP_LAYER_IDS)[number];
