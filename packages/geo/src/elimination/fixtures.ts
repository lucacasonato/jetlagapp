// Fixtures for the elimination engine (GEO-06): constraint lists on the golden
// map (`test/golden/map.ts`) with hand-checked candidate sets. Shared by the
// Vitest suite and the Deno determinism snapshot.
//
// Layout recap (mdeg = 1/1000 degree; 1 mdeg of longitude is 111.32 m and of
// latitude 110.57 m near the equator): the stations are
//
//   y=350      f(-20)  g(20)  h(60)        m1b(-100)  m2b(150)  m3b(260)
//   y=300  a(-80) b(-40) c(0) d(40) e(80)
//   y=250                                  m1a(-100)  m2a(150)  m3a(260)
//
// The zone radius is 500 m (4.49 mdeg of longitude). Stations on one row are
// 40 mdeg (4452.7 m) apart, rows are 50 mdeg (5528.7 m) apart. Each case
// states the numbers its expected set follows from.

import { km, type Length, m, mi } from "@jetlag/rules";
import { deltaEncode, packCoords } from "../format/index.ts";
import type { MapBundle, PointCategoryKey } from "../format/index.ts";
import { buildGoldenMap, type GoldenMap } from "../../test/golden/map.ts";
import type { EliminationMap } from "./engine.ts";
import type {
  Constraint,
  ConstraintSpec,
  EliminationInput,
  SeekerPoint,
} from "./types.ts";

export const STATION_IDS = [
  "a",
  "b",
  "c",
  "d",
  "e",
  "f",
  "g",
  "h",
  "m1a",
  "m1b",
  "m2a",
  "m2b",
  "m3a",
  "m3b",
] as const;
type Short = (typeof STATION_IDS)[number];

/** `"a b c"` to `["st-a", "st-b", "st-c"]`. */
export const ids = (s: string): string[] =>
  s.split(/\s+/).filter((x) => x !== "").map((x) => `st-${x}`);

/** Every station except the listed ones. */
export const except = (s: string): string[] => {
  const skip = new Set(s.split(/\s+/));
  return STATION_IDS.filter((x: Short) => !skip.has(x)).map((x) => `st-${x}`);
};

export const at = (x: number, y: number): { lon: number; lat: number } => ({
  lon: x / 1000,
  lat: y / 1000,
});
export const pin = (x: number, y: number): SeekerPoint => ({
  ...at(x, y),
  accuracyM: 5,
});

export function constraint(
  id: string,
  spec: ConstraintSpec,
  o: Partial<Omit<Constraint, "id" | "spec">> = {},
): Constraint {
  return {
    id,
    generation: 0,
    enabled: true,
    possiblyFalse: false,
    inEndGame: false,
    spec,
    ...o,
  };
}

export function input(
  constraints: readonly Constraint[],
  o: Partial<EliminationInput> = {},
): EliminationInput {
  return {
    units: "metric",
    zoneRadius: m(500),
    generation: 0,
    constraints,
    strict: false,
    ...o,
  };
}

// ---- Maps -------------------------------------------------------------------

export function asEliminationMap(
  g: GoldenMap,
  bundle: MapBundle = g.bundle,
): EliminationMap {
  return { bundle, layers: g.layers, streets: g.streets, dem: g.dem };
}

const e6 = (x: number, y: number): [number, number] => [
  Math.round(x * 1000),
  Math.round(y * 1000),
];

/** The golden map with one point category replaced. Points are `[id, x, y]` in mdeg. */
export function withPoints(
  g: GoldenMap,
  key: PointCategoryKey,
  points: readonly (readonly [string, number, number])[],
): EliminationMap {
  const bundle = structuredClone(g.bundle);
  const add = (s: string) => {
    const i = bundle.strings.indexOf(s);
    if (i >= 0) return i;
    bundle.strings.push(s);
    return bundle.strings.length - 1;
  };
  const entry = bundle.categories.find((c) => c.key === key)!;
  const packed = points.map(([, x, y]) => e6(x, y));
  entry.features = {
    id: points.map((p) => p[0]),
    name: points.map((p) => add(`${p[0]} name`)),
    lonE6: deltaEncode(packed.map((p) => p[0])),
    latE6: deltaEncode(packed.map((p) => p[1])),
    openingHours: points.map(() => -1),
    tz: points.map(() => -1),
    provenance: points.map(() => add("manual")),
  };
  return asEliminationMap(g, bundle);
}

/** The golden map with a rectangular exclusion zone (mdeg). */
export function withExclusion(
  g: GoldenMap,
  [x0, y0, x1, y1]: readonly [number, number, number, number],
): EliminationMap {
  const bundle = structuredClone(g.bundle);
  bundle.exclusions.push({
    id: "ex-1",
    name: -1,
    polygons: [{
      rings: [packCoords([e6(x0, y0), e6(x1, y0), e6(x1, y1), e6(x0, y1)])],
    }],
  });
  return asEliminationMap(g, bundle);
}

export type FixtureMaps = {
  golden: EliminationMap;
  /** Two museums at (-60, 300) and (-20, 300): their bisector is x = -40, through b. */
  museums: EliminationMap;
  /** An exclusion zone that covers all of c's zone and none of b's. */
  excluded: EliminationMap;
  /** The golden map without a DEM. */
  noDem: EliminationMap;
};

/** The golden map as the answer engine takes it (tests compare against it). */
export function goldenAnswerMap(): Promise<GoldenMap> {
  return buildGoldenMap();
}

export async function fixtureMaps(): Promise<FixtureMaps> {
  const g = await buildGoldenMap();
  return {
    golden: asEliminationMap(g),
    museums: withPoints(g, "museum", [
      ["mus-1", -60, 300],
      ["mus-2", -20, 300],
    ]),
    excluded: withExclusion(g, [-30, 290, 10, 310]),
    noDem: { bundle: g.bundle, layers: g.layers, streets: g.streets },
  };
}

// ---- Cases ------------------------------------------------------------------

export type Case = {
  id: string;
  why: string;
  map: keyof FixtureMaps;
  input: EliminationInput;
  /** Remaining station ids, in bundle order. */
  remaining: string[];
};

const q = (
  id: string,
  asked: Extract<ConstraintSpec, { kind: "question" }>["asked"],
  answer: Extract<ConstraintSpec, { kind: "question" }>["answer"],
  o: Partial<Omit<Constraint, "id" | "spec">> = {},
) => constraint(id, { kind: "question", asked, answer }, o);

const radarAtC = (answer: "yes" | "no") =>
  q("q1", { question: "radar.r4", anchor: pin(0, 300) }, answer);

const circle = (x: number, y: number, radius: Length) => ({
  centers: [at(x, y)],
  radius,
});

export const CASES: Case[] = [
  // Radar. r4 is 5 km (metric) and 3 mi = 4828 m (imperial). Seekers at c.
  {
    id: "radar-yes-5km",
    why:
      "Zones within 5 km of c: b and d are 4452.7 m away (zone edge 3952.7 m), " +
      "f and g are 5960 m away (5460 m), a and e 8905 m.",
    map: "golden",
    input: input([radarAtC("yes")]),
    remaining: ids("b c d"),
  },
  {
    id: "radar-no-5km",
    why:
      "A zone is out when it lies inside the 5 km disk: c (500 m) and b, d " +
      "(4452.7 + 500 = 4952.7 m). f and g reach 6460 m.",
    map: "golden",
    input: input([radarAtC("no")]),
    remaining: except("b c d"),
  },
  {
    id: "radar-no-4.9km",
    why: "With 4.9 km only c is inside: b's zone reaches 4952.7 m.",
    map: "golden",
    input: input([
      q("q1", {
        question: "radar.choose",
        anchor: pin(0, 300),
        distance: km(4.9),
      }, "no"),
    ]),
    remaining: except("c"),
  },
  {
    id: "radar-yes-3mi-imperial",
    why:
      "Imperial room: 3 mi = 4828.03 m and a zone radius of 1/4 mi = 402.3 m. " +
      "b and d: 4452.7 - 402.3 < 4828; f and g: 5960 - 402 > 4828.",
    map: "golden",
    input: input([
      q("q1", { question: "radar.r4", anchor: pin(0, 300) }, "yes"),
    ], { units: "imperial", zoneRadius: mi(0.25) }),
    remaining: ids("b c d"),
  },

  // Thermometer. Start (-100, 300), end (-60, 300): the bisector is x = -80.
  {
    id: "thermometer-hotter",
    why: "Hotter is east of x = -80. The m1 stations (x = -100) are 20 mdeg " +
      "(2226 m) west, beyond their 500 m zones. a is on the line.",
    map: "golden",
    input: input([
      q("q1", {
        question: "thermometer.t1",
        start: pin(-100, 300),
        end: pin(-60, 300),
      }, "hotter"),
    ]),
    remaining: except("m1a m1b"),
  },
  {
    id: "thermometer-colder",
    why:
      "Colder is x <= -80. Only a (on the line) and the m1 stations (west) " +
      "have zones there; b is 40 mdeg east.",
    map: "golden",
    input: input([
      q("q1", {
        question: "thermometer.t1",
        start: pin(-100, 300),
        end: pin(-60, 300),
      }, "colder"),
    ]),
    remaining: ids("a m1a m1b"),
  },

  // Administrative divisions.
  {
    id: "admin1-yes",
    why:
      "Seekers in West Prefecture (x < 0). c sits on the boundary x = 0, so " +
      "its zone is in both prefectures; g is 20 mdeg (2226 m) east.",
    map: "golden",
    input: input([
      q("q1", { question: "matching.admin_1", anchor: pin(-500, 300) }, "yes"),
    ]),
    remaining: ids("a b c f m1a m1b"),
  },
  {
    id: "admin1-no",
    why:
      "The East Prefecture side: c on the boundary and everything east of it.",
    map: "golden",
    input: input([
      q("q1", { question: "matching.admin_1", anchor: pin(-500, 300) }, "no"),
    ]),
    remaining: ids("c d e g h m2a m2b m3a m3b"),
  },
  {
    id: "admin4-yes",
    why:
      "Altstadt covers x -100..0, y 200..400. c and the m1 stations sit on its " +
      "edges; d is 40 mdeg east of it.",
    map: "golden",
    input: input([
      q("q1", { question: "matching.admin_4", anchor: pin(-50, 300) }, "yes"),
    ]),
    remaining: ids("a b c f m1a m1b"),
  },
  {
    id: "admin4-no",
    why:
      "Not Altstadt: a, b and f have their whole zone inside it; c and the " +
      "m1 stations straddle its edge.",
    map: "golden",
    input: input([
      q("q1", { question: "matching.admin_4", anchor: pin(-50, 300) }, "no"),
    ]),
    remaining: except("a b f"),
  },
  {
    id: "admin4-null",
    why: "Level 4 covers x -100..100, y 200..400 as two divisions that share " +
      "x = 0. Null means the hider is outside both: the zones of a to h lie " +
      "inside the union (c is inside only the union of the two); the m1 " +
      "zones stick out over its west edge.",
    map: "golden",
    input: input([
      q("q1", { question: "matching.admin_4", anchor: pin(-500, 300) }, "null"),
    ]),
    remaining: ids("m1a m1b m2a m2b m3a m3b"),
  },

  // Landmass: the sea y -150..150 splits the north and south land at y = 0.
  {
    id: "landmass-yes-north",
    why: "Seekers on the north land: every station lies in its Voronoi cell.",
    map: "golden",
    input: input([
      q("q1", { question: "matching.landmass", anchor: pin(-500, 300) }, "yes"),
    ]),
    remaining: ids("a b c d e f g h m1a m1b m2a m2b m3a m3b"),
  },
  {
    id: "landmass-no-north",
    why:
      "A different landmass than the north land: no station is south of y = 0.",
    map: "golden",
    input: input([
      q("q1", { question: "matching.landmass", anchor: pin(-500, 300) }, "no"),
    ]),
    remaining: [],
  },

  // Nearest point feature: two museums, bisector x = -40 through b.
  {
    id: "museum-yes-west-cell",
    why:
      "Seekers nearest mus-1. Its cell is x <= -40. b is on the bisector and " +
      "ties go to mus-1; a and the m1 stations are west; f is 20 mdeg east.",
    map: "museums",
    input: input([
      q("q1", { question: "matching.museum", anchor: pin(-70, 300) }, "yes"),
    ]),
    remaining: ids("a b m1a m1b"),
  },
  {
    id: "museum-no-west-cell",
    why: "Not mus-1's cell: x >= -40. a (-80) and the m1 stations (-100) are " +
      "entirely west; b straddles the bisector.",
    map: "museums",
    input: input([
      q("q1", { question: "matching.museum", anchor: pin(-70, 300) }, "no"),
    ]),
    remaining: except("a m1a m1b"),
  },
  {
    id: "airport-null",
    why: "The airport category is empty: a null answer constrains nothing.",
    map: "golden",
    input: input([
      q(
        "q1",
        { question: "matching.commercial_airport", anchor: pin(0, 300) },
        "null",
      ),
    ]),
    remaining: STATION_IDS.map((s) => `st-${s}`),
  },

  // Station-based matching.
  {
    id: "name-length-yes",
    why:
      "The seekers' station Stadelhofen has 11 graphemes. So do Zürich Enge " +
      "(with its combining diaeresis) and Albisrieden.",
    map: "golden",
    input: input([
      q("q1", {
        question: "matching.station_name_length",
        seekerStation: "st-d",
      }, "yes"),
    ]),
    remaining: ids("d f m3b"),
  },
  {
    id: "name-length-no",
    why: "Every station that does not have 11 graphemes.",
    map: "golden",
    input: input([
      q("q1", {
        question: "matching.station_name_length",
        seekerStation: "st-d",
      }, "no"),
    ]),
    remaining: except("d f m3b"),
  },
  {
    id: "transit-line-express-yes",
    why:
      "Pattern 1 is the S1 express: it stops at a, c and e and passes b and d.",
    map: "golden",
    input: input([
      q("q1", { question: "matching.transit_line", pattern: 1 }, "yes"),
    ]),
    remaining: ids("a c e"),
  },
  {
    id: "transit-line-express-no",
    why: "Not a stop of the express: the pass-through stations b and d remain.",
    map: "golden",
    input: input([
      q("q1", { question: "matching.transit_line", pattern: 1 }, "no"),
    ]),
    remaining: except("a c e"),
  },

  // Streets: the streets are at x 1000..1250, far east of every station.
  {
    id: "street-yes-alpha",
    why:
      "Seekers on Alpha Way (x 1190). Every station is nearer to a western " +
      "street, so no zone is in Alpha Way's cell.",
    map: "golden",
    input: input([
      q(
        "q1",
        { question: "matching.street_or_path", anchor: pin(1190, 270) },
        "yes",
      ),
    ]),
    remaining: [],
  },
  {
    id: "street-no-alpha",
    why: "The complement keeps every station.",
    map: "golden",
    input: input([
      q(
        "q1",
        { question: "matching.street_or_path", anchor: pin(1190, 270) },
        "no",
      ),
    ]),
    remaining: STATION_IDS.map((s) => `st-${s}`),
  },

  // Measuring.
  {
    id: "coastline-closer",
    why:
      "Seekers at y = 250 are 100 mdeg (11057 m) from the north shore. Closer " +
      "keeps zones within 11057 m: the y = 250 stations (exactly that far). " +
      "y = 300 is 16586 m away (16086 m at the zone edge).",
    map: "golden",
    input: input([
      q(
        "q1",
        { question: "measuring.coastline", anchor: pin(-100, 250) },
        "closer",
      ),
    ]),
    remaining: ids("m1a m2a m3a"),
  },
  {
    id: "coastline-further",
    why:
      "Seekers at y = 350 are 22115 m from the shore. Further needs a point " +
      "beyond that: only the y = 350 stations (exactly that far at their " +
      "centre, so the northern half of the zone is further).",
    map: "golden",
    input: input([
      q(
        "q1",
        { question: "measuring.coastline", anchor: pin(-100, 350) },
        "further",
      ),
    ]),
    remaining: ids("f g h m1b m2b m3b"),
  },
  {
    id: "park-closer",
    why:
      "Seekers at m1a, nearest park 90 mdeg (10018 m) west. Closer keeps the " +
      "zones within 10018 m of a park (m1a itself); b is 14.9 km from the " +
      "nearest park.",
    map: "golden",
    input: input([
      q("q1", { question: "measuring.park", anchor: pin(-100, 250) }, "closer"),
    ]),
    remaining: ids("m1a"),
  },
  {
    id: "sea-level-closer",
    why:
      "The DEM rises 2 m per mdeg of longitude. Seekers at x = -100 are 200 m " +
      "below sea level. Closer: abs(e) <= 200 m, so |x| <= 100. The m2 and " +
      "m3 stations (x 150, 260) are higher in absolute terms even at their " +
      "zone edge (291 m).",
    map: "golden",
    input: input([
      q(
        "q1",
        { question: "measuring.sea_level", anchor: pin(-100, 300) },
        "closer",
      ),
    ]),
    remaining: except("m2a m2b m3a m3b"),
  },
  {
    id: "sea-level-further",
    why:
      "Further: abs(e) > 200 m somewhere in the zone. Stations at |x| <= 80 " +
      "reach at most 169 m. The m1 stations reach 209 m on their west edge.",
    map: "golden",
    input: input([
      q(
        "q1",
        { question: "measuring.sea_level", anchor: pin(-100, 300) },
        "further",
      ),
    ]),
    remaining: ids("m1a m1b m2a m2b m3a m3b"),
  },
  {
    id: "sea-level-no-dem",
    why:
      "A map without a DEM and no seeker elevation: the constraint is skipped, " +
      "nothing is eliminated.",
    map: "noDem",
    input: input([
      q(
        "q1",
        { question: "measuring.sea_level", anchor: pin(-100, 300) },
        "closer",
      ),
    ]),
    remaining: STATION_IDS.map((s) => `st-${s}`),
  },
  {
    id: "sea-level-given-elevation",
    why:
      "The seekers' elevation (-200.0 m) arrives with the question; no DEM needed.",
    map: "noDem",
    input: input([
      q("q1", {
        question: "measuring.sea_level",
        anchor: pin(-100, 300),
        seekerElevationDm: -2000,
      }, "closer"),
    ]),
    remaining: except("m2a m2b m3a m3b"),
  },

  // Tentacles.
  {
    id: "tentacle-museum-place",
    why:
      "Seekers at (-50, 300) have only mus-1 within 2 km (1113 m). The answer " +
      "is mus-1, so the hider is within 2 km of the seekers: b's zone only " +
      "(a is 3339 m away).",
    map: "museums",
    input: input([
      q("q1", { question: "tentacle.museums", anchor: pin(-50, 300) }, {
        place: "mus-1",
      }),
    ]),
    remaining: ids("b"),
  },
  {
    id: "tentacle-museum-not-within-reach",
    why:
      "Not within reach: the hider is more than 2 km away. b's zone (up to " +
      "1613 m from the seekers) is inside the circle and is eliminated.",
    map: "museums",
    input: input([
      q(
        "q1",
        { question: "tentacle.museums", anchor: pin(-50, 300) },
        "not_within_reach",
      ),
    ]),
    remaining: except("b"),
  },
  {
    id: "tentacle-metro-place",
    why:
      "L room, seekers at (50, 300): M1, M2 and M3 lines are 16.7, 11.1 and " +
      "23.4 km away, all within 25 km. The answer is M2: its cell is " +
      "x 25..205 (the bisectors of M1/M2 and M2/M3). g (x 20, zone edge " +
      "24.5) is 55 m short of the cell.",
    map: "golden",
    input: input([
      q("q1", { question: "tentacle.metro_lines", anchor: pin(50, 300) }, {
        place: "m2",
      }),
    ]),
    remaining: ids("d e h m2a m2b"),
  },

  // Implicit constraints.
  {
    id: "outside-circles",
    why:
      "Bridge Troll style: seekers at c were at least 5 km away. b, c and d " +
      "are inside the circle with their whole zones (4952.7 m at most).",
    map: "golden",
    input: input([
      constraint("c1", {
        kind: "outside_circles",
        ...circle(0, 300, km(5)),
      }),
    ]),
    remaining: except("b c d"),
  },
  {
    id: "inside-circles",
    why: "Long Shot cast: the seekers were within 5 km of the hider.",
    map: "golden",
    input: input([
      constraint("c1", {
        kind: "inside_circles",
        ...circle(0, 300, km(5)),
      }),
    ]),
    remaining: ids("b c d"),
  },
  {
    id: "closer-to",
    why:
      "U-Turn: the hider is closer to p (-60, 300) than to the next station " +
      "N (-20, 300): x <= -40. b is on the line.",
    map: "golden",
    input: input([
      constraint("c1", {
        kind: "closer_to",
        near: at(-60, 300),
        far: at(-20, 300),
      }),
    ]),
    remaining: ids("a b m1a m1b"),
  },
  {
    id: "seekers-in-zone",
    why: "End game announced: seekers at 1 mdeg (111 m) from a and at m2a. " +
      "Stations with a seeker within 500 m: a and m2a.",
    map: "golden",
    input: input([
      constraint("c1", {
        kind: "seekers_in_zone",
        positions: [at(-79, 300), at(150, 250)],
      }),
    ]),
    remaining: ids("a m2a"),
  },
  {
    id: "long-shot-wrong-guess",
    why: "A wrong Long Shot guess eliminates that station.",
    map: "golden",
    input: input([
      constraint("c1", { kind: "stations", ids: ["st-c"], relation: "except" }),
    ]),
    remaining: except("c"),
  },
  {
    id: "eliminate-area",
    why:
      "A drawn polygon x -90..10, y 200..400 covers the zones of a, b, c and f " +
      "completely. The m1 stations (x -100) and g (20) are not covered.",
    map: "golden",
    input: input([
      constraint("c1", {
        kind: "eliminate_area",
        polygons: [[[
          [-0.09, 0.2],
          [0.01, 0.2],
          [0.01, 0.4],
          [-0.09, 0.4],
          [-0.09, 0.2],
        ]]],
      }),
    ]),
    remaining: except("a b c f"),
  },

  // Constraint handling.
  {
    id: "disabled-constraint",
    why: "A constraint the seekers switched off does nothing.",
    map: "golden",
    input: input([{ ...radarAtC("yes"), enabled: false }]),
    remaining: STATION_IDS.map((s) => `st-${s}`),
  },
  {
    id: "old-generation",
    why: "A constraint of an earlier zone generation does not apply (02 §4.1).",
    map: "golden",
    input: input([{ ...radarAtC("yes"), generation: 0 }], { generation: 1 }),
    remaining: STATION_IDS.map((s) => `st-${s}`),
  },
  {
    id: "two-constraints",
    why: "Radar yes (b, c, d) and the thermometer hotter at x = -80 (all but " +
      "m1): the zone must meet each region, here b, c and d both do.",
    map: "golden",
    input: input([
      radarAtC("yes"),
      q("q2", {
        question: "thermometer.t1",
        start: pin(-100, 300),
        end: pin(-60, 300),
      }, "hotter"),
    ]),
    remaining: ids("b c d"),
  },
  {
    id: "moved-between-questions",
    why: "Two radars whose circles do not meet: seekers at b with 1 km yes, " +
      "then d with 1 km yes. The hider moved, so each only needs its own " +
      "region, but a station must meet both: nothing does (b and d are 8.9 km " +
      "apart, zones of 500 m).",
    map: "golden",
    input: input([
      q("q1", {
        question: "radar.choose",
        anchor: pin(-40, 300),
        distance: km(1),
      }, "yes"),
      q("q2", {
        question: "radar.choose",
        anchor: pin(40, 300),
        distance: km(1),
      }, "yes"),
    ]),
    remaining: [],
  },

  // Zone clipping.
  {
    id: "clip-excluded-zone",
    why:
      "Exclusion x -30..10, y 290..310 covers the whole zone of c (x +-4.5, " +
      "y 295.5..304.5) but not b's (x -44.5..-35.5). Radar yes keeps b, c " +
      "and d unless c is clipped away.",
    map: "excluded",
    input: input([radarAtC("yes")]),
    remaining: ids("b d"),
  },
  {
    id: "no-clip-excluded-zone",
    why: "The same without clipping keeps c.",
    map: "excluded",
    input: input([radarAtC("yes")], { clipZone: false }),
    remaining: ids("b c d"),
  },
];

// ---- Strict mode -------------------------------------------------------------

const lens = (radius: Length, strict: boolean): EliminationInput =>
  input([
    q(
      "q1",
      {
        question: "radar.choose",
        anchor: pin(-20, 300),
        distance: radius,
      },
      "yes",
      { inEndGame: true },
    ),
    q(
      "q2",
      {
        question: "radar.choose",
        anchor: pin(20, 300),
        distance: radius,
      },
      "yes",
      { inEndGame: true },
    ),
  ], { strict });

/**
 * Radar circles around (-20, 300) and (20, 300), centres 4452.7 m apart.
 * c is 2226.4 m from each. With radius 1800 m no point is within 1800 m of
 * both (they would need to be 3600 m of total path), but c's zone meets each
 * circle alone (2226.4 - 500 = 1726.4). With 2300 m the lens around c is
 * 148 m wide.
 */
export const STRICT_CASES: {
  id: string;
  why: string;
  input: EliminationInput;
  remaining: string[];
}[] = [
  {
    id: "strict-off-1800",
    why: "Station level only: c meets both circles separately.",
    input: lens(m(1800), false),
    remaining: ids("c"),
  },
  {
    id: "strict-on-1800",
    why: "The end game fixes the hider: no point is in both circles.",
    input: lens(m(1800), true),
    remaining: [],
  },
  {
    id: "strict-on-2300",
    why: "The lens around c is 148 m wide, so c survives jointly.",
    input: lens(m(2300), true),
    remaining: ids("c"),
  },
];
