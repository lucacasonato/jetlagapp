// Parameters of the physical layers (MAP-04b: coastline, water, borders,
// streets, DEM). Changing any of them changes the artifacts, so
// `PIPELINE_VERSION` must be bumped with it.

/**
 * Narrowest channel that still counts as part of the coast (rules: "never
 * less than 1 mi / 1.6 km across", 02 §2.3). The map format has one coastline
 * layer, so one width is built: the metric one. The imperial 1 mi is 9.3 m
 * wider. A second layer per unit set needs a format change (see report).
 */
export const COASTLINE_WIDTH_M = 1_600;

/** Edge of the working frame around the border, so that sea and lakes connect (02 §2.3). */
export const COAST_FRAME_M = 50_000;

/**
 * Shore this close to the opened water still counts as coast, as a share of
 * the opening radius. Opening rounds the corners of a bay, so without it the
 * shore within the radius of every corner would be lost. At 0.5 a right-angle
 * corner is covered completely. The price is a stub of this length at the
 * mouth of every creek narrower than the width.
 */
export const COAST_CORNER_SHARE = 0.5;

/** Coastline features are cut into pieces of at most this length. */
export const COAST_SEGMENT_M = 5_000;

/**
 * The OSM water is simplified by this much (each part of its union) before
 * the sea is added: the coast and the sea come from this water. A country of
 * ditches (the Netherlands) has millions of corners in the coast frame.
 */
export const WATER_SIMPLIFY_M = 5;

/**
 * The width test (the openings) reads a coarser copy of the water. It only
 * decides which shore is coast; the lines come from the water above.
 */
export const COAST_TEST_SIMPLIFY_M = 25;

/**
 * Coast whose narrowest channel is within this share of the width (either
 * way) goes to the review queue (02 §2.3 step 5).
 */
export const COAST_REVIEW_SHARE = 0.2;

/** Doubtful shore shorter than this is the rounding of a harbour corner, not a decision. */
export const COAST_REVIEW_MIN_M = 50;

/**
 * An author's reject cuts a review stretch out of the coast with this margin
 * on every side, metres. The stretch and the coast come from two separate
 * computations, so their lines differ by rounding.
 */
export const COAST_DECISION_MARGIN_M = 2;

/** Segments of a circle quadrant in buffers. 16 keeps the error near 1 m at r = 800 m. */
export const BUFFER_QUAD_SEGMENTS = 16;

/** Layer files are simplified to this tolerance (format: `LAYER_FILE_REQUIREMENTS.simplifyM`). */
export const SIMPLIFY_M = 1;

/** Coordinates in layer files are rounded to this many degrees. */
export const COORD_STEP_DEG = 1e-6;

/** International border segments this close to the coast are sea boundaries and dropped. */
export const BORDER_COAST_TOLERANCE_M = 2;

/** Streets are kept this far outside the border (02 §2.5: "border + buffer"). */
export const STREET_BUFFER_M = 1_000;

/** Ways of one street whose ends are within this distance are joined into one street. */
export const STREET_JOIN_M = 0.5;

/** The DEM covers the border plus this margin (02 §2.2). */
export const DEM_MARGIN_M = 2_000;

/** Canonical zoom of the DEM (02 §2.2): about 19 m per pixel at the equator. */
export const DEM_CANONICAL_ZOOM = 13;
export const DEM_MIN_ZOOM = 8;

/**
 * Elevations are stored rounded to this step (metres). GLO-30 is good to
 * metres, and full Terrarium precision (1/256 m) leaves noise in two of the
 * three channels that PNG cannot compress: 0.25 m makes the tiles less than
 * half the size. Every reader sees the same stored values.
 */
export const DEM_STEP_M = 0.25;

/** Pinned DEM source, recorded in `SourceSnapshot.dem`. */
export const DEM_SNAPSHOT_ID = "copernicus-glo30-2021_1";

/** Wikidata items of the Great Lakes, which count like the ocean (rules: "a great lake"). */
export const GREAT_LAKE_WIKIDATA = [
  "Q1066", // Lake Superior
  "Q1169", // Lake Michigan
  "Q1383", // Lake Huron
  "Q5492", // Lake Erie
  "Q1062", // Lake Ontario
] as const;

/** Named water below this area is a review item, not in the layer (02 §1.9: 0.1 ha). */
export const WATER_MIN_NAMED_M2 = 1_000;

/** Unnamed water from this area up is a review item (02 §1.9: 10 ha). */
export const WATER_MIN_UNNAMED_M2 = 100_000;

/** Highway classes that are not walkable streets (02 §1.9). */
export const NON_STREET_HIGHWAYS = [
  "motorway",
  "motorway_link",
  "bus_guideway",
  "busway",
  "escape",
  "raceway",
  "proposed",
  "construction",
  "corridor",
  "services",
  "rest_area",
  "elevator",
] as const;

/** `water=*` values that are not bodies of water (02 §1.9: pools, wastewater). */
export const NON_WATER_VALUES = [
  "wastewater",
  "sewage",
  "pool",
  "swimming_pool",
] as const;

export const COPERNICUS_ATTRIBUTION =
  "Contains modified Copernicus DEM GLO-30 data. © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved";
export const COPERNICUS_URL = "https://doi.org/10.5270/ESA-c5d3d65";
