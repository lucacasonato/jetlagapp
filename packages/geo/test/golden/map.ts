// The golden test map (GEO-02): hand-built, small geometry, in the MAP-01
// format (`@jetlag/geo/format`). Every expected answer in `cases/` can be
// worked out from the numbers in this file.
//
// What is in the format and what is not
// -------------------------------------
// The bundle (stations, lines, patterns, point features) is a real `MapBundle`
// and is validated against the schema. The format package does not read the
// FlatGeobuf layer files, the street file or the DEM, so the golden map keeps
// those as plain data next to the bundle: GeoJSON-style layer features,
// street ways and an elevation function. GEO-01/03 adapt them.
//
// Units
// -----
// Layout numbers below are in "mdeg": 1/1000 degree. At the equator 1 mdeg of
// longitude is 111.3195 m and 1 mdeg of latitude is 110.574 m (changes by less
// than 1e-6 over this map). Points are written (x, y) = (lon, lat) in mdeg.
//
// Layout (x to the east, y to the north, not to scale)
// ----------------------------------------------------
//   y= 600  +----------------------------- border: x -2000..2000, y -600..600
//           |  NORTH LAND  (landmass lm-a, ids lowest)
//           |   POI kits, stations, streets, wards, Mirror Lake (-900..-800)
//   y= 150  +----- coastline coast-n --------------------------------------
//           |  CENTRAL SEA (water w-sea), the equator y=0 runs through it
//   y=-150  +----- coastline coast-s --------------------------------------
//           |  SOUTH LAND  (landmass lm-b)
//   y=-600  +-----------------------------
//
// The map is mirror-symmetric about the equator (sea, coastlines, border) and
// the admin borders are symmetric about x=0. Equal distances in the tie cases
// come from that symmetry, so they are exact (02 §4.2.1: equal after rounding
// to whole centimetres).
//
// Admin divisions (all full height, y -600..600 unless noted)
//   L1  d1-a x -2000..0     d1-b x 0..2000                 (boundary x=0)
//   L2  d2-a x<0,y>0  d2-b x>0,y>0  d2-c x<0,y<0  d2-d x>0,y<0 (boundaries x=0 and y=0)
//   L3  d3-a x -2000..-500  d3-b x -500..500  d3-c x 500..2000
//   L4  d4-a x -100..0, y 200..400   d4-b x 0..100, y 200..400  (partial coverage)
//
// Point kits. Each kit category has features f1..f3 around its centre (cx, cy):
//   f1 (cx-10, cy)   f2 (cx+10, cy)   f3 (cx, cy-25)
// plus, for museum/library/movie_theater/hospital (2 km / 1 mi tentacles),
//   f4 (cx, cy+17.5)  = 1935 m north of the centre: inside 2 km, outside 1 mi
// and for zoo/amusement_park (25 km / 15 mi tentacles),
//   f4 (cx+220, cy)   = 24.49 km east: inside 25 km, outside 15 mi (24.14 km)
//   f5 (cx-300, cy)   = 33.4 km west: outside both
// Centres: see `KIT_CENTERS`. commercial_airport and aquarium are empty.
//
// Ids are bytewise ordered (`mus-1` < `mus-2`), so the lowest id wins ties
// (02 §4.2.1).
//
// DEM: ground elevation is `2000 m per degree of longitude` (2 m per mdeg of
// x, zero at x=0, negative to the west). A plane is reproduced exactly by
// bilinear interpolation on any grid, so the expected values do not depend on
// the DEM tile layout. TODO(GEO-03): adapt `GoldenDem` to the real reader.
import {
  BUNDLE_FORMAT,
  BUNDLE_FORMAT_VERSION,
  CATEGORY_KEYS,
  type CategoryEntry,
  type CategoryKey,
  computeMapVersionId,
  deltaEncode,
  graphemeCount,
  type LayerFileKey,
  type MapBundle,
  MapBundle as MapBundleSchema,
  NEAR_LAYER_KEYS,
  packCoords,
  POINT_CATEGORY_KEYS,
  type PointE6,
  type QuestionAvailability,
  type SourceSnapshot,
  TRANSIT_MODES,
  type ValidationEntry,
} from "../../src/format/index.ts";
import { ALL_QUESTION_IDS } from "./types.ts";

// ---- Plain data next to the bundle -----------------------------------------

type LonLat = [lon: number, lat: number];

export type GoldenLayerFeature = {
  id: string;
  name?: string;
  /** Metro layer: id of the line in the bundle. */
  lineId?: string;
  /** Division layers: 1..4. */
  level?: number;
  geometry:
    | { type: "MultiLineString"; coordinates: LonLat[][] }
    /** GeoJSON winding: outer ring counter-clockwise, holes clockwise, rings closed. */
    | { type: "MultiPolygon"; coordinates: LonLat[][][] };
};

/** One way of the street file (`streets.fgb`, 02 §2.5). Vertices shared by two ways are intersections. */
export type GoldenStreet = {
  id: string;
  /** Curated name; unnamed ways have none. */
  name?: string;
  highway: string;
  line: LonLat[];
};

export type GoldenDem = {
  description: string;
  /** Ground elevation in metres at a point (degrees). */
  elevationM(lonDeg: number, latDeg: number): number;
};

export type GoldenMap = {
  bundle: MapBundle;
  layers: Partial<Record<LayerFileKey, GoldenLayerFeature[]>>;
  streets: GoldenStreet[];
  dem: GoldenDem;
};

// ---- Helpers ---------------------------------------------------------------

/** mdeg to degrees. */
const deg = (mdeg: number) => mdeg / 1000;
const ll = (x: number, y: number): LonLat => [deg(x), deg(y)];
const e6 = (x: number, y: number): PointE6 => [
  Math.round(x * 1000),
  Math.round(y * 1000),
];

/** Closed rectangle ring, counter-clockwise. */
function rect(x0: number, y0: number, x1: number, y1: number): LonLat[] {
  return [ll(x0, y0), ll(x1, y0), ll(x1, y1), ll(x0, y1), ll(x0, y0)];
}
/** Same rectangle, clockwise (for holes). */
function rectCw(x0: number, y0: number, x1: number, y1: number): LonLat[] {
  return [ll(x0, y0), ll(x0, y1), ll(x1, y1), ll(x1, y0), ll(x0, y0)];
}
/** A horizontal line with a vertex every `step` mdeg (long segments are densified, 02 §4.2.1). */
function hline(y: number, x0: number, x1: number, step: number): LonLat[] {
  const out: LonLat[] = [];
  for (let x = x0; x <= x1; x += step) out.push(ll(x, y));
  return out;
}
function vline(x: number, y0: number, y1: number, step: number): LonLat[] {
  const out: LonLat[] = [];
  for (let y = y0; y <= y1; y += step) out.push(ll(x, y));
  return out;
}

class StringTable {
  readonly list: string[] = [""];
  readonly #index = new Map<string, number>([["", 0]]);
  add(s: string): number {
    let i = this.#index.get(s);
    if (i === undefined) {
      i = this.list.length;
      this.list.push(s);
      this.#index.set(s, i);
    }
    return i;
  }
}

// ---- Point kits ------------------------------------------------------------

type KitCategory =
  | "mountain"
  | "park"
  | "amusement_park"
  | "zoo"
  | "golf_course"
  | "movie_theater"
  | "hospital"
  | "library"
  | "foreign_consulate"
  | "museum"
  | "rail_station";

export const KIT_CENTERS: Record<KitCategory, readonly [x: number, y: number]> =
  {
    mountain: [-600, 250],
    park: [-200, 250],
    amusement_park: [200, 250],
    zoo: [600, 250],
    golf_course: [-600, 380],
    movie_theater: [-200, 380],
    hospital: [200, 380],
    library: [600, 380],
    foreign_consulate: [-600, 510],
    museum: [-200, 510],
    rail_station: [200, 510],
  };

export const KIT_PREFIX: Record<KitCategory, string> = {
  mountain: "mtn",
  park: "park",
  amusement_park: "ap",
  zoo: "zoo",
  golf_course: "golf",
  movie_theater: "mov",
  hospital: "hos",
  library: "lib",
  foreign_consulate: "con",
  museum: "mus",
  rail_station: "rail",
};

const KIT_TITLE: Record<KitCategory, string> = {
  mountain: "Mountain",
  park: "Park",
  amusement_park: "Amusement Park",
  zoo: "Zoo",
  golf_course: "Golf Course",
  movie_theater: "Cinema",
  hospital: "Hospital",
  library: "Library",
  foreign_consulate: "Consulate",
  museum: "Museum",
  rail_station: "Rail Stop",
};

/** Categories with a 2 km / 1 mi tentacle: they get f4 north of the centre. */
const NEAR_TENTACLE: readonly KitCategory[] = [
  "museum",
  "library",
  "movie_theater",
  "hospital",
];
/** Categories with a 25 km / 15 mi tentacle: they get f4 and f5 far east/west. */
const FAR_TENTACLE: readonly KitCategory[] = ["zoo", "amusement_park"];

/** Positions (mdeg) of a kit's features, in id order f1, f2, ... */
export function kitFeatures(cat: KitCategory): [number, number][] {
  const [cx, cy] = KIT_CENTERS[cat];
  const pts: [number, number][] = [
    [cx - 10, cy],
    [cx + 10, cy],
    [cx, cy - 25],
  ];
  if (NEAR_TENTACLE.includes(cat)) pts.push([cx, cy + 17.5]);
  if (FAR_TENTACLE.includes(cat)) {
    pts.push([cx + 220, cy], [cx - 300, cy]);
  }
  return pts;
}

// ---- Stations, lines, patterns --------------------------------------------

type StationDef = {
  id: string;
  name: string;
  at: readonly [x: number, y: number];
  /** Bitmask over TRANSIT_MODES. */
  modes: number;
};

const RAIL = 1 << TRANSIT_MODES.indexOf("rail");
const METRO = 1 << TRANSIT_MODES.indexOf("metro");
const TRAM = 1 << TRANSIT_MODES.indexOf("tram");

// Name lengths in graphemes (spaces and hyphens count, 02 §4.2.2):
//   Central Station 15, Zürich HB 9, Wipkingen 9, Stadelhofen 11,
//   Bad-Ragaz 9 (the hyphen counts), "Zürich Enge" with a combining
//   diaeresis 11 (12 UTF-16 code units), 新宿駅 3, Zug 3.
export const STATIONS: readonly StationDef[] = [
  { id: "st-a", name: "Central Station", at: [-80, 300], modes: RAIL },
  { id: "st-b", name: "Zürich HB", at: [-40, 300], modes: RAIL },
  { id: "st-c", name: "Wipkingen", at: [0, 300], modes: RAIL },
  { id: "st-d", name: "Stadelhofen", at: [40, 300], modes: RAIL },
  { id: "st-e", name: "Bad-Ragaz", at: [80, 300], modes: RAIL },
  { id: "st-f", name: "Zürich Enge", at: [-20, 350], modes: TRAM },
  { id: "st-g", name: "新宿駅", at: [20, 350], modes: TRAM },
  { id: "st-h", name: "Zug", at: [60, 350], modes: TRAM },
  { id: "st-m1a", name: "Rosental", at: [-100, 250], modes: METRO },
  { id: "st-m1b", name: "Kreuzplatz", at: [-100, 350], modes: METRO },
  { id: "st-m2a", name: "Seefeld", at: [150, 250], modes: METRO },
  { id: "st-m2b", name: "Bellevue", at: [150, 350], modes: METRO },
  { id: "st-m3a", name: "Triemli", at: [260, 250], modes: METRO },
  { id: "st-m3b", name: "Albisrieden", at: [260, 350], modes: METRO },
];

const stationIndex = (id: string) => STATIONS.findIndex((s) => s.id === id);

const LINES = [
  { id: "s1", name: "S1", color: 0xe30613, mode: "rail" },
  { id: "t1", name: "T1", color: 0x2e8b57, mode: "tram" },
  { id: "m1", name: "M1", color: 0x0050aa, mode: "metro" },
  { id: "m2", name: "M2", color: 0xf59e0b, mode: "metro" },
  { id: "m3", name: "M3", color: 0x7c3aed, mode: "metro" },
] as const;

/** Pattern indexes, used by the cases (`pattern` input of matching.transit_line). */
export const PATTERN = {
  s1LocalEast: 0,
  s1ExpressEast: 1,
  s1LocalWest: 2,
  t1: 3,
  m1: 4,
  m2: 5,
  m3: 6,
} as const;

const PATTERNS: {
  line: string;
  headsign: string;
  stations: string[];
  stops: string;
}[] = [
  {
    line: "s1",
    headsign: "Bad-Ragaz",
    stations: ["st-a", "st-b", "st-c", "st-d", "st-e"],
    stops: "11111",
  },
  // Express: stops at Central, Wipkingen and Bad-Ragaz; passes Zürich HB and
  // Stadelhofen without stopping (02 §2.9, §4.2.2: pass-through is "no").
  {
    line: "s1",
    headsign: "Bad-Ragaz",
    stations: ["st-a", "st-b", "st-c", "st-d", "st-e"],
    stops: "10101",
  },
  {
    line: "s1",
    headsign: "Central Station",
    stations: ["st-e", "st-d", "st-c", "st-b", "st-a"],
    stops: "11111",
  },
  {
    line: "t1",
    headsign: "Zug",
    stations: ["st-f", "st-g", "st-h"],
    stops: "111",
  },
  {
    line: "m1",
    headsign: "Kreuzplatz",
    stations: ["st-m1a", "st-m1b"],
    stops: "11",
  },
  {
    line: "m2",
    headsign: "Bellevue",
    stations: ["st-m2a", "st-m2b"],
    stops: "11",
  },
  {
    line: "m3",
    headsign: "Albisrieden",
    stations: ["st-m3a", "st-m3b"],
    stops: "11",
  },
];

// ---- Layers ---------------------------------------------------------------

function buildLayers(): GoldenMap["layers"] {
  const poly = (rings: LonLat[][][]) => ({
    type: "MultiPolygon" as const,
    coordinates: rings,
  });
  const lines = (coordinates: LonLat[][]) => ({
    type: "MultiLineString" as const,
    coordinates,
  });
  return {
    // Curated coastline (02 §1.9): the sea shores only. Mirror Lake is not
    // here: it does not flow into the sea (rules diagram, "not a coastline").
    coastline: [
      {
        id: "coast-n",
        name: "North shore",
        geometry: lines([hline(150, -2000, 2000, 400)]),
      },
      {
        id: "coast-s",
        name: "South shore",
        geometry: lines([hline(-150, -2000, 2000, 400)]),
      },
    ],
    // No international border and no high-speed line inside this map.
    international_border: [],
    high_speed_line: [],
    admin_border_1: [
      { id: "ab1-1", geometry: lines([vline(0, -600, 600, 200)]) },
    ],
    admin_border_2: [
      { id: "ab2-1", geometry: lines([vline(0, -600, 600, 200)]) },
      { id: "ab2-2", geometry: lines([hline(0, -2000, 2000, 400)]) },
    ],
    admin_division_1: [
      {
        id: "d1-a",
        name: "West Prefecture",
        level: 1,
        geometry: poly([[rect(-2000, -600, 0, 600)]]),
      },
      {
        id: "d1-b",
        name: "East Prefecture",
        level: 1,
        geometry: poly([[rect(0, -600, 2000, 600)]]),
      },
    ],
    admin_division_2: [
      {
        id: "d2-a",
        name: "North West District",
        level: 2,
        geometry: poly([[rect(-2000, 0, 0, 600)]]),
      },
      {
        id: "d2-b",
        name: "North East District",
        level: 2,
        geometry: poly([[rect(0, 0, 2000, 600)]]),
      },
      {
        id: "d2-c",
        name: "South West District",
        level: 2,
        geometry: poly([[rect(-2000, -600, 0, 0)]]),
      },
      {
        id: "d2-d",
        name: "South East District",
        level: 2,
        geometry: poly([[rect(0, -600, 2000, 0)]]),
      },
    ],
    admin_division_3: [
      {
        id: "d3-a",
        name: "Weststadt",
        level: 3,
        geometry: poly([[rect(-2000, -600, -500, 600)]]),
      },
      {
        id: "d3-b",
        name: "Mitte",
        level: 3,
        geometry: poly([[rect(-500, -600, 500, 600)]]),
      },
      {
        id: "d3-c",
        name: "Oststadt",
        level: 3,
        geometry: poly([[rect(500, -600, 2000, 600)]]),
      },
    ],
    // Level 4 covers only the centre (02 §4.2.2: neither covered is null, one covered is no).
    admin_division_4: [
      {
        id: "d4-a",
        name: "Altstadt",
        level: 4,
        geometry: poly([[rect(-100, 200, 0, 400)]]),
      },
      {
        id: "d4-b",
        name: "Enge",
        level: 4,
        geometry: poly([[rect(0, 200, 100, 400)]]),
      },
    ],
    // lm-a holds the enclosed island of Mirror Lake as a second polygon
    // (enclosed islands are merged into the parent, 02 §4.2.2).
    landmass: [
      {
        id: "lm-a",
        name: "North land",
        geometry: poly([
          [rect(-2000, 150, 2000, 600), rectCw(-900, 300, -800, 360)],
          [rect(-865, 320, -835, 340)],
        ]),
      },
      {
        id: "lm-b",
        name: "South land",
        geometry: poly([[rect(-2000, -600, 2000, -150)]]),
      },
    ],
    body_of_water: [
      // Hole = the island, which is land.
      {
        id: "w-lake",
        name: "Mirror Lake",
        geometry: poly([[
          rect(-900, 300, -800, 360),
          rectCw(-865, 320, -835, 340),
        ]]),
      },
      {
        id: "w-sea",
        name: "Central Sea",
        geometry: poly([[rect(-2000, -150, 2000, 150)]]),
      },
    ],
    // Metro lines run north-south; the feature id is the line id.
    metro_line: [
      {
        id: "m1",
        name: "M1",
        lineId: "m1",
        geometry: lines([vline(-100, 200, 400, 100)]),
      },
      {
        id: "m2",
        name: "M2",
        lineId: "m2",
        geometry: lines([vline(150, 200, 400, 100)]),
      },
      {
        id: "m3",
        name: "M3",
        lineId: "m3",
        geometry: lines([vline(260, 200, 400, 100)]),
      },
    ],
  };
}

// Streets (all in the north land, x 1000..1250):
//   way-01 + way-02  "Jet Lag St", joined at (1050,300): one street
//   way-03           "Jet Lag St East", joined at (1100,300): a different street
//   way-04           "Jet Lag St" again, not connected: a different street
//   way-05           "Cross Rd", ends on the (1050,300) junction
//   way-06           unnamed footway with a vertex at (1050,400) where way-07
//                    meets it: it is two streets, (1000..1050) and (1050..1100)
//   way-07           unnamed footway
//   way-08, way-09   "Alpha Way" and "Beta Way", parallel meridians 20 mdeg apart
const STREETS: GoldenStreet[] = [
  {
    id: "way-01",
    name: "Jet Lag St",
    highway: "residential",
    line: [ll(1000, 300), ll(1050, 300)],
  },
  {
    id: "way-02",
    name: "Jet Lag St",
    highway: "residential",
    line: [ll(1050, 300), ll(1100, 300)],
  },
  {
    id: "way-03",
    name: "Jet Lag St East",
    highway: "residential",
    line: [ll(1100, 300), ll(1150, 300)],
  },
  {
    id: "way-04",
    name: "Jet Lag St",
    highway: "residential",
    line: [ll(1000, 350), ll(1100, 350)],
  },
  {
    id: "way-05",
    name: "Cross Rd",
    highway: "residential",
    line: [ll(1050, 250), ll(1050, 300)],
  },
  {
    id: "way-06",
    highway: "footway",
    line: [ll(1000, 400), ll(1050, 400), ll(1100, 400)],
  },
  { id: "way-07", highway: "footway", line: [ll(1050, 400), ll(1050, 450)] },
  {
    id: "way-08",
    name: "Alpha Way",
    highway: "residential",
    line: [ll(1190, 250), ll(1190, 300)],
  },
  {
    id: "way-09",
    name: "Beta Way",
    highway: "residential",
    line: [ll(1210, 250), ll(1210, 300)],
  },
];

const DEM: GoldenDem = {
  description:
    "Plane: 2000 m per degree of longitude, no latitude term. 2 m per mdeg of x.",
  elevationM: (lonDeg) => 2000 * lonDeg,
};

// ---- Bundle ----------------------------------------------------------------

const DEFINITION_OPTIONS: Partial<
  Record<CategoryKey, Record<string, boolean | number>>
> = {
  foreign_consulate: { embassiesCount: false },
  museum: { galleriesCount: false },
};

const ELEV_RADII_M = [402.336, 500, 804.672, 1000];
const M_PER_DEG_LON = (6378137 * Math.PI) / 180;

export async function buildGoldenMap(): Promise<GoldenMap> {
  const strings = new StringTable();
  const tz = strings.add("Etc/UTC");

  // Stations
  const stations = {
    id: STATIONS.map((s) => s.id),
    name: STATIONS.map((s) => strings.add(s.name)),
    nameLength: STATIONS.map((s) => graphemeCount(s.name)),
    lonE6: deltaEncode(STATIONS.map((s) => e6(...s.at)[0])),
    latE6: deltaEncode(STATIONS.map((s) => e6(...s.at)[1])),
    tz: STATIONS.map(() => tz),
    parent: STATIONS.map(() => -1),
    modes: STATIONS.map((s) => s.modes),
  };
  const lines = {
    id: LINES.map((l) => l.id),
    name: LINES.map((l) => strings.add(l.name)),
    color: LINES.map((l) => l.color),
    mode: LINES.map((l) => TRANSIT_MODES.indexOf(l.mode)),
  };
  const patterns = {
    line: PATTERNS.map((p) => LINES.findIndex((l) => l.id === p.line)),
    headsign: PATTERNS.map((p) => strings.add(p.headsign)),
    station: PATTERNS.map((p) => p.stations.map(stationIndex)),
    stops: PATTERNS.map((p) => p.stops),
    shape: PATTERNS.map((p) =>
      packCoords(p.stations.map((id) => e6(...STATIONS[stationIndex(id)]!.at)))
    ),
    source: PATTERNS.map(() => "osm" as const),
    tripCount: PATTERNS.map(() => null),
    weekdayMask: PATTERNS.map(() => null),
    serviceStart: PATTERNS.map(() => null),
    serviceEnd: PATTERNS.map(() => null),
  };

  // Point features
  const layers = buildLayers();
  const featureCounts: Record<string, number> = {};
  const categories: CategoryEntry[] = CATEGORY_KEYS.map((key) => {
    let features: CategoryEntry["features"];
    if ((POINT_CATEGORY_KEYS as readonly string[]).includes(key)) {
      const pts = key in KIT_CENTERS ? kitFeatures(key as KitCategory) : [];
      const prefix = key in KIT_PREFIX ? KIT_PREFIX[key as KitCategory] : key;
      const title = key in KIT_TITLE ? KIT_TITLE[key as KitCategory] : key;
      const packed = pts.map((p) => e6(p[0], p[1]));
      features = {
        id: pts.map((_, i) => `${prefix}-${i + 1}`),
        name: pts.map((_, i) => strings.add(`${title} ${i + 1}`)),
        lonE6: deltaEncode(packed.map((p) => p[0])),
        latE6: deltaEncode(packed.map((p) => p[1])),
        openingHours: pts.map(() => -1),
        tz: pts.map(() => -1),
        provenance: pts.map(() => strings.add("manual")),
      };
      featureCounts[key] = pts.length;
    } else {
      featureCounts[key] = 0;
    }
    return {
      key,
      enabled: true,
      definitionKey: `map.category.${key}.definition`,
      options: DEFINITION_OPTIONS[key] ?? {},
      ...(features ? { features } : {}),
    };
  });
  for (const [key, feats] of Object.entries(layers)) {
    featureCounts[key] = feats.length;
  }
  featureCounts["street"] = STREETS.length;

  // Question availability: empty categories and layers answer null (02 §1.11).
  const nullQuestions = new Set([
    "matching.commercial_airport",
    "matching.aquarium",
    "measuring.commercial_airport",
    "measuring.aquarium",
    "measuring.high_speed_line",
    "measuring.international_border",
    "tentacle.aquariums",
  ]);
  const questionAvailability: Record<string, QuestionAvailability> = {};
  for (const id of ALL_QUESTION_IDS) {
    questionAvailability[id] = nullQuestions.has(id)
      ? { state: "alwaysNull", reason: "category_empty" }
      : { state: "available" };
  }

  const validation: ValidationEntry[] = POINT_CATEGORY_KEYS
    .filter((k) => featureCounts[k] === 0)
    .map((k) => ({
      code: "CATEGORY_EMPTY" as const,
      severity: "warning" as const,
      params: { category: k },
      featureRefs: [],
    }));

  // Elevation facts per station from the DEM plane (planar in longitude).
  const centerDm = STATIONS.map((s) =>
    Math.round(DEM.elevationM(deg(s.at[0]), deg(s.at[1])) * 10)
  );
  const minAbsDm: number[][] = [];
  const maxAbsDm: number[][] = [];
  for (const r of ELEV_RADII_M) {
    const dEle = (2000 * r) / M_PER_DEG_LON; // metres of elevation change over r
    minAbsDm.push(STATIONS.map((s) => {
      const c = DEM.elevationM(deg(s.at[0]), deg(s.at[1]));
      const lo = c - dEle;
      const hi = c + dEle;
      return Math.round(
        (lo <= 0 && hi >= 0 ? 0 : Math.min(Math.abs(lo), Math.abs(hi))) * 10,
      );
    }));
    maxAbsDm.push(STATIONS.map((s) => {
      const c = DEM.elevationM(deg(s.at[0]), deg(s.at[1]));
      return Math.round(Math.max(Math.abs(c - dEle), Math.abs(c + dEle)) * 10);
    }));
  }

  // Planar area estimate; the golden answers never use it.
  const areaM2 = Math.round(4 * M_PER_DEG_LON * 1.2 * 110_574);

  const sourceSnapshot: SourceSnapshot = {
    osmReplicationAt: "2026-12-01T00:00:00Z",
    feeds: [],
    dem: "golden-plane",
    basemapBuild: "none",
    pipelineVersion: "golden-1",
    geoAlgoVersion: "0",
  };
  const mapVersionId = await computeMapVersionId({
    inputs: { golden: 1 },
    sourceSnapshot,
  });

  const bundle: MapBundle = {
    format: BUNDLE_FORMAT,
    formatVersion: BUNDLE_FORMAT_VERSION,
    mapVersionId,
    pipelineVersion: sourceSnapshot.pipelineVersion,
    geoAlgoVersion: sourceSnapshot.geoAlgoVersion,
    primaryTimeZone: "Etc/UTC",
    bbox: [-2_000_000, -600_000, 2_000_000, 600_000],
    strings: strings.list,
    border: {
      polygons: [{
        rings: [packCoords([
          e6(-2000, -600),
          e6(2000, -600),
          e6(2000, 600),
          e6(-2000, 600),
        ])],
      }],
      areaM2,
    },
    exclusions: [],
    divisions: [1, 2, 3, 4].map((level) => ({
      level,
      applicable: true,
      name: strings.add(
        ["prefecture", "district", "municipality", "ward"][level - 1]!,
      ),
      coveragePct: level === 4 ? 0.8 : 100,
    })),
    stations,
    lines,
    patterns,
    categories,
    // TODO(GEO-06): the per-station index of nearest layer features is left
    // empty. Answers are computed from the layers (02 §4.2) and do not read it.
    featureIndex: {
      nearest: {},
      near: Object.fromEntries(
        NEAR_LAYER_KEYS.map((k) => [
          k,
          {
            start: new Array(STATIONS.length + 1).fill(0),
            feature: [],
            dCm: [],
          },
        ]),
      ) as unknown as MapBundle["featureIndex"]["near"],
      elev: { radiiM: ELEV_RADII_M, centerDm, minAbsDm, maxAbsDm },
    },
    questionAvailability,
    validation,
    deckRecommendations: [],
    rules: {
      intro: "Hand-built golden map for geo tests. Made up, not a real place.",
      versionNumber: 1,
      publishedAt: "2026-12-22T12:00:00Z",
      changelog: "",
      featuresInExclusionsCount: true,
      anchorMode: "station",
      recommendedSize: "L",
    },
    attribution: [{
      id: "golden",
      kind: "other",
      text: "Hand-built golden test map. Not a real place.",
    }],
    stats: {
      stationCount: STATIONS.length,
      areaM2,
      featureCounts: featureCounts as Record<CategoryKey, number>,
    },
  };

  return {
    bundle: MapBundleSchema.parse(bundle),
    layers,
    streets: STREETS,
    dem: DEM,
  };
}

export type { KitCategory };
