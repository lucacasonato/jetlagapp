// Fixture cases for the curse conditions and classifiers (GEO-05). Every
// expectation is worked out by hand from the layout in `map.ts` and the
// golden map, and from the rule it checks. The Vitest suite and the Deno
// determinism test run the same table.
//
// How the numbers were made
// -------------------------
// Equator cases. The equator is a geodesic, so two points on it are exactly
// `a * dLon` apart (a = 6378137 m): 1e-7 degree is 1.1131949 cm. So a point
// `k` units (1e-7 degree) east of a feature is `k * 1.1131949` cm from it,
// rounded to whole centimetres before it is compared (02 §4.2.1):
//   8 km     k = 718652 -> 799999.75 -> 800000 cm;   718651 -> 799998.6 -> 799999
//   5 mi     k = 722849 -> 804671.83 -> 804672 cm;   722848 -> 804670.7 -> 804671
//   4 km     k = 359326 -> 399999.87 -> 400000 cm
//   3 km     k = 269495 -> 300000.46 -> 300000 cm;   269496 -> 300001.6 -> 300002
//   2 mi     k = 289139 -> 321868.06 -> 321868 cm;   289140 -> 321869.2 -> 321869
//            (2 mi is 321868.8 cm, so 321868 is inside and 321869 is outside)
//   50 mi    k = 7228492 -> 8046720.49 -> 8046720 cm; 7228491 -> 8046719.4 -> 8046719
//   80 km    k = 7186522 -> 7999999.70 -> 8000000 cm; 7186521 -> 7999998.6 -> 7999999
//   15 km    k = 1347473 -> 1500000.08 -> 1500000 cm; 1347474 -> 1500001.2 -> 1500001
//   10 mi    k = 1445698 -> 1609343.65 -> 1609344 cm; 1445699 -> 1609344.8 -> 1609345
//   1 km     k = 89831 -> 99999.41 -> 99999 cm;       89832 -> 100000.5 -> 100001
//   0.5 mi   k = 72285 -> 80467.29 -> 80467 cm;       72286 -> 80468.4 -> 80468
//            (0.5 mi is 80467.2 cm)
//   150 m    k = 13475 -> 15000.30 -> 15000 cm;       13474 -> 14999.2 -> 14999
//   500 ft   k = 13690 -> 15239.64 -> 15240 cm (152.4 m); 13689 -> 15238.5 -> 15239
//   300 m    k = 26950 -> 30000.60 -> 30001 cm;       26949 -> 29999.5 -> 29999
//   1000 ft  k = 27381 -> 30480.39 -> 30480 cm;       27380 -> 30479.3 -> 30479
//   500 m    k = 44916 -> 50000.26 -> 50000 cm;       44917 -> 50001.4 -> 50001
//   1/4 mi   k = 36142 -> 40233.09 -> 40233 cm;       36143 -> 40234.2 -> 40234
//            (1/4 mi is 40233.6 cm)
// Meridian cases. A geodesic that leaves a meridian at azimuth 90 is
// perpendicular to it, so a point `d` metres from a meridian foot that way is
// exactly `d` from the meridian. Cases use d half a metre either side of the
// threshold, which is far above the 1e-7 degree (1 cm) quantization.
// Both land on a facts-only `pass`; the tests also check the distance.
import { cardDef, HIDING_ZONE_RADIUS, type UnitSystem } from "@jetlag/rules";
import {
  classifyInZone,
  classifyTransit,
  type ConditionMap,
  type ConditionOutcome,
  detectEndGame,
  detectPassThrough,
  evaluateCurseConditions,
  nextStopOnPattern,
  suggestPatterns,
  type TrailSample,
  zoneRadiusCm,
  type ZoneSpec,
} from "../../src/conditions/index.ts";
import {
  ctx,
  direct,
  eq,
  fixAt,
  NOW,
  one,
  type P,
  sampleAt,
  summary,
  walk,
} from "./helpers.ts";

export type Case = {
  id: string;
  /** The rule or edge case the expectation encodes. */
  why: string;
  run(map: ConditionMap): unknown;
  expected: unknown;
};

const HIDER_AT_ORIGIN = fixAt(eq(0));

/** The same map without its street layer (a new object, so a new cache). */
function withoutStreets(map: ConditionMap): ConditionMap {
  const { bundle, layers, dem } = map;
  return { bundle, layers, dem };
}

function cond(
  map: ConditionMap,
  cardId: string,
  c: ReturnType<typeof ctx>,
  conditionId?: string,
): ConditionOutcome {
  const card = cardDef(cardId);
  if (card === undefined) throw new Error(`no card ${cardId}`);
  const results = evaluateCurseConditions(map, card, c);
  const hit = conditionId === undefined
    ? results[0]
    : results.find((r) => r.id === conditionId);
  if (hit === undefined) throw new Error(`no condition ${conditionId}`);
  return hit.outcome;
}

/** `{check, pass}` for outcomes whose distances are not exact to the cm. */
function passOnly(o: ConditionOutcome) {
  if (o.check !== "computed" && o.check !== "partial") return summary(o);
  return { check: o.check, pass: o.pass };
}

const computed = (pass: boolean, cm: (number | null)[]) => ({
  check: "computed",
  pass,
  cm,
});

// Positions for the S1 patterns of the golden map (lat 0.3, lon in degrees).
const S1 = (lon: number): P => ({ lon, lat: 0.3 });
const ST_B = S1(-0.04);
const ST_C = S1(0);

const ZONE_M: ZoneSpec = {
  center: { lat: 0.3, lon: 0 },
  baseRadius: HIDING_ZONE_RADIUS.M,
  radiusFactor: 1,
};
const ZONE_EQ: ZoneSpec = {
  center: { lat: 0, lon: 0 },
  baseRadius: HIDING_ZONE_RADIUS.M,
  radiusFactor: 1,
};

const LAKE_FOOT: P = { lon: -0.8, lat: 0.33 };
const ALPHA_FOOT: P = { lon: 1.19, lat: 0.275 };
const MUSEUM_F2: P = { lon: -0.19, lat: 0.51 };

// ---- Distance conditions ----------------------------------------------------

function distanceCase(
  id: string,
  why: string,
  card: string,
  u: UnitSystem,
  size: "S" | "M" | "L",
  seeker: P,
  expectedPass: boolean,
  expectedCm: number,
  hider = true,
  conditionId?: string,
): Case {
  return {
    id,
    why,
    run: (map) =>
      summary(cond(
        map,
        card,
        ctx({
          units: u,
          size,
          hider: hider ? HIDER_AT_ORIGIN : null,
          seekers: [one("s1", seeker)],
        }),
        conditionId,
      )),
    expected: computed(expectedPass, [expectedCm]),
  };
}

const LANDLINE = "x_curse_landline";
const LONG_SHOT = "x_curse_long_shot";
const PLANE = "x_curse_planespotter";
const POST = "x_curse_post_office";
const QUILL = "x_curse_quill";
const HSC = "x_curse_hide_and_seek_ception";
const AIRPORT: P = { lon: 0.5, lat: 0 };
const PO: P = { lon: 1.0, lat: 0 };
const STOP1: P = { lon: 1.5, lat: 0 };
const east = (from: P, k: number): P => eq(Math.round(from.lon * 1e7) + k);

export const CONDITION_CASES: Case[] = [
  // Seekers far from hider (Bridge Troll, Landline, Freewheeler, Blind
  // Wanderer, Plagued Word): every seeker at least D away, inclusive.
  distanceCase(
    "landline.M.metric.at-limit",
    "8 km is inclusive: 800000 cm passes",
    LANDLINE,
    "metric",
    "M",
    eq(718652),
    true,
    800000,
  ),
  distanceCase(
    "landline.M.metric.1cm-short",
    "799999 cm is short of 8 km",
    LANDLINE,
    "metric",
    "M",
    eq(718651),
    false,
    799999,
  ),
  distanceCase(
    "landline.M.imperial.at-limit",
    "5 mi in an imperial room is 804672 cm, not 8 km",
    LANDLINE,
    "imperial",
    "M",
    eq(722849),
    true,
    804672,
  ),
  distanceCase(
    "landline.M.imperial.1cm-short",
    "804671 cm is short of 5 mi",
    LANDLINE,
    "imperial",
    "M",
    eq(722848),
    false,
    804671,
  ),
  distanceCase(
    "landline.S.metric",
    "size S uses 4 km, not the size M 8 km",
    LANDLINE,
    "metric",
    "S",
    eq(359326),
    true,
    400000,
  ),
  distanceCase(
    "landline.L.imperial.at-limit",
    "50 mi is 8046720 cm",
    LANDLINE,
    "imperial",
    "L",
    eq(7228492),
    true,
    8046720,
  ),
  distanceCase(
    "landline.L.imperial.short",
    "8046719 cm is short of 50 mi",
    LANDLINE,
    "imperial",
    "L",
    eq(7228491),
    false,
    8046719,
  ),
  distanceCase(
    "landline.L.metric.at-limit",
    "80 km is 8000000 cm",
    LANDLINE,
    "metric",
    "L",
    eq(7186522),
    true,
    8000000,
  ),
  distanceCase(
    "landline.L.metric.short",
    "7999999 cm is short of 80 km",
    LANDLINE,
    "metric",
    "L",
    eq(7186521),
    false,
    7999999,
  ),
  {
    id: "landline.two-seekers.one-short",
    why:
      "every seeker must be far enough: one short seeker fails; facts sorted by id",
    run: (map) =>
      summary(cond(
        map,
        LANDLINE,
        ctx({
          units: "metric",
          hider: HIDER_AT_ORIGIN,
          seekers: [one("s2", eq(718652)), one("s1", eq(718651))],
        }),
      )),
    expected: computed(false, [799999, 800000]),
  },
  {
    id: "landline.seeker-without-fix.is-partial",
    why: "a seeker with a stale fix (61 s) makes it P and is named",
    run: (map) =>
      summary(cond(
        map,
        LANDLINE,
        ctx({
          units: "metric",
          hider: HIDER_AT_ORIGIN,
          seekers: [one("s1", eq(718652)), one("s2", eq(718652), { ageS: 61 })],
        }),
      )),
    expected: { check: "partial", pass: true, cm: [800000], missing: ["s2"] },
  },
  {
    id: "landline.partial-with-cross",
    why: "a computed cross stands even when another seeker has no fix",
    run: (map) =>
      summary(cond(
        map,
        LANDLINE,
        ctx({
          units: "metric",
          hider: HIDER_AT_ORIGIN,
          seekers: [one("s1", eq(10)), one("s2", eq(718652), { ageS: 61 })],
        }),
      )),
    expected: { check: "partial", pass: false, cm: [11], missing: ["s2"] },
  },
  {
    id: "landline.no-seeker-fix",
    why: "no seeker with a usable fix: falls back to asserted",
    run: (map) =>
      summary(cond(
        map,
        LANDLINE,
        ctx({
          units: "metric",
          hider: HIDER_AT_ORIGIN,
          seekers: [one("s1", eq(718652), { accuracyM: 50.01 })],
        }),
      )),
    expected: { check: "asserted", reason: "no_seeker_fix" },
  },
  {
    id: "landline.no-seekers-at-all",
    why: "an empty seeker list is the same as no usable fix",
    run: (map) =>
      summary(
        cond(map, LANDLINE, ctx({ units: "metric", hider: HIDER_AT_ORIGIN })),
      ),
    expected: { check: "asserted", reason: "no_seeker_fix" },
  },
  {
    id: "landline.hider-inaccurate",
    why: "hider fix worse than 50 m: asserted",
    run: (map) =>
      summary(cond(
        map,
        LANDLINE,
        ctx({
          units: "metric",
          hider: fixAt(eq(0), { accuracyM: 50.01 }),
          seekers: [one("s1", eq(718652))],
        }),
      )),
    expected: { check: "asserted", reason: "hider_fix_unusable" },
  },
  {
    id: "landline.hider-missing",
    why: "no hider fix: asserted",
    run: (map) =>
      summary(cond(
        map,
        LANDLINE,
        ctx({ units: "metric", seekers: [one("s1", eq(718652))] }),
      )),
    expected: { check: "asserted", reason: "hider_fix_unusable" },
  },
  {
    id: "landline.fix-at-both-limits",
    why: "60 s old and 50 m accurate are both inclusive limits: usable",
    run: (map) =>
      summary(cond(
        map,
        LANDLINE,
        ctx({
          units: "metric",
          hider: fixAt(eq(0), { ageS: 60, accuracyM: 50 }),
          seekers: [one("s1", eq(718652), { ageS: 60, accuracyM: 50 })],
        }),
      )),
    expected: computed(true, [800000]),
  },

  // Seekers near hider (Long Shot).
  distanceCase(
    "long-shot.S.metric.at-limit",
    "size S 3 km inclusive",
    LONG_SHOT,
    "metric",
    "S",
    eq(269495),
    true,
    300000,
  ),
  distanceCase(
    "long-shot.S.metric.over",
    "300002 cm is outside 3 km",
    LONG_SHOT,
    "metric",
    "S",
    eq(269496),
    false,
    300002,
  ),
  distanceCase(
    "long-shot.S.imperial.inside",
    "2 mi is 321868.8 cm: 321868 is inside",
    LONG_SHOT,
    "imperial",
    "S",
    eq(289139),
    true,
    321868,
  ),
  distanceCase(
    "long-shot.S.imperial.outside",
    "321869 cm is outside 2 mi (321868.8)",
    LONG_SHOT,
    "imperial",
    "S",
    eq(289140),
    false,
    321869,
  ),

  // Seekers near a point category.
  distanceCase(
    "planespotter.metric.at-limit",
    "15 km from the airport, inclusive",
    PLANE,
    "metric",
    "M",
    east(AIRPORT, 1347473),
    true,
    1500000,
    false,
  ),
  distanceCase(
    "planespotter.metric.over",
    "1500001 cm is outside 15 km",
    PLANE,
    "metric",
    "M",
    east(AIRPORT, 1347474),
    false,
    1500001,
    false,
  ),
  distanceCase(
    "planespotter.imperial.at-limit",
    "10 mi is 1609344 cm",
    PLANE,
    "imperial",
    "M",
    east(AIRPORT, 1445698),
    true,
    1609344,
    false,
  ),
  distanceCase(
    "planespotter.imperial.over",
    "1609345 cm is outside 10 mi",
    PLANE,
    "imperial",
    "M",
    east(AIRPORT, 1445699),
    false,
    1609345,
    false,
  ),
  distanceCase(
    "post-office.metric.inside",
    "1 km: 99999 cm is inside",
    POST,
    "metric",
    "M",
    east(PO, 89831),
    true,
    99999,
    false,
    "seekers_near_post_office",
  ),
  distanceCase(
    "post-office.metric.outside",
    "100001 cm is outside 1 km",
    POST,
    "metric",
    "M",
    east(PO, 89832),
    false,
    100001,
    false,
    "seekers_near_post_office",
  ),
  distanceCase(
    "post-office.imperial.inside",
    "0.5 mi is 80467.2 cm: 80467 is inside",
    POST,
    "imperial",
    "M",
    east(PO, 72285),
    true,
    80467,
    false,
    "seekers_near_post_office",
  ),
  distanceCase(
    "post-office.imperial.outside",
    "80468 cm is outside 0.5 mi",
    POST,
    "imperial",
    "M",
    east(PO, 72286),
    false,
    80468,
    false,
    "seekers_near_post_office",
  ),
  {
    id: "post-office.open-hours-asserted",
    why:
      "open for the next hour is asserted in this task (hours need the opening_hours lib)",
    run: (map) =>
      summary(cond(
        map,
        POST,
        ctx({ units: "metric", seekers: [one("s1", east(PO, 0))] }),
        "post_office_open_next_hour",
      )),
    expected: { check: "asserted", reason: "asserted_only" },
  },

  // Seekers far from any transit stop (Quill, Hide-and-Seek-ception).
  distanceCase(
    "quill.metric.at-limit",
    "150 m from the stop, inclusive",
    QUILL,
    "metric",
    "M",
    east(STOP1, 13475),
    true,
    15000,
    false,
  ),
  distanceCase(
    "quill.metric.short",
    "14999 cm is short of 150 m",
    QUILL,
    "metric",
    "M",
    east(STOP1, 13474),
    false,
    14999,
    false,
  ),
  distanceCase(
    "quill.imperial.at-limit",
    "500 ft is 15240 cm",
    QUILL,
    "imperial",
    "M",
    east(STOP1, 13690),
    true,
    15240,
    false,
  ),
  distanceCase(
    "quill.imperial.short",
    "15239 cm is short of 500 ft",
    QUILL,
    "imperial",
    "M",
    east(STOP1, 13689),
    false,
    15239,
    false,
  ),
  distanceCase(
    "quill.at-the-stop",
    "standing at the stop is 0 cm away",
    QUILL,
    "metric",
    "M",
    east(STOP1, 0),
    false,
    0,
    false,
  ),
  distanceCase(
    "hide-and-seek-ception.metric.at-limit",
    "300 m: 30001 cm passes",
    HSC,
    "metric",
    "M",
    east(STOP1, 26950),
    true,
    30001,
    false,
    "seekers_far_from_station",
  ),
  distanceCase(
    "hide-and-seek-ception.metric.short",
    "29999 cm is short of 300 m",
    HSC,
    "metric",
    "M",
    east(STOP1, 26949),
    false,
    29999,
    false,
    "seekers_far_from_station",
  ),
  distanceCase(
    "hide-and-seek-ception.imperial.at-limit",
    "1000 ft is 30480 cm",
    HSC,
    "imperial",
    "M",
    east(STOP1, 27381),
    true,
    30480,
    false,
    "seekers_far_from_station",
  ),
  distanceCase(
    "hide-and-seek-ception.imperial.short",
    "30479 cm is short of 1000 ft",
    HSC,
    "imperial",
    "M",
    east(STOP1, 27380),
    false,
    30479,
    false,
    "seekers_far_from_station",
  ),
  {
    id: "hide-and-seek-ception.single-fix-transit-unknown",
    why:
      "one sample has no speed: the off-transit hint is unknown, not a guess",
    run: (map) =>
      summary(cond(
        map,
        HSC,
        ctx({ units: "metric", seekers: [one("s1", east(STOP1, 26950))] }),
        "seekers_off_transit",
      )),
    expected: { check: "classifier", hint: "unknown", missing: [] },
  },

  // Seekers near water (Water Weight, Seabird).
  ...([
    ["metric", 299.5, true, "300 m: 299.5 m from the lake edge is inside"],
    ["metric", 300.5, false, "300.5 m is outside 300 m"],
    ["imperial", 304.3, true, "1000 ft is 304.8 m: 304.3 m is inside"],
    ["imperial", 305.3, false, "305.3 m is outside 1000 ft"],
  ] as const).map(([u, d, pass, why]): Case => ({
    id: `water-weight.${u}.${d}m`,
    why,
    run: (map) =>
      passOnly(cond(
        map,
        "curse_water_weight",
        ctx({
          units: u,
          seekers: [one("s1", direct(LAKE_FOOT, 90, d))],
        }),
      )),
    expected: { check: "computed", pass },
  })),
  ...([
    ["metric", 999.5, true, "1 km: 999.5 m from the lake edge is inside"],
    ["metric", 1000.5, false, "1000.5 m is outside 1 km"],
    ["imperial", 804.2, true, "0.5 mi is 804.672 m: 804.2 m is inside"],
    ["imperial", 805.2, false, "805.2 m is outside 0.5 mi"],
  ] as const).map(([u, d, pass, why]): Case => ({
    id: `seabird.${u}.${d}m`,
    why,
    run: (map) =>
      passOnly(cond(
        map,
        "x_curse_seabird",
        ctx({
          units: u,
          seekers: [one("s1", direct(LAKE_FOOT, 90, d))],
        }),
        "seekers_near_natural_water",
      )),
    expected: { check: "computed", pass },
  })),
  {
    id: "water-weight.inside-the-lake",
    why: "inside a water polygon the distance is 0",
    run: (map) =>
      summary(cond(
        map,
        "curse_water_weight",
        ctx({
          units: "metric",
          seekers: [one("s1", { lon: -0.88, lat: 0.31 })],
        }),
      )),
    expected: computed(true, [0]),
  },
  {
    id: "water-weight.on-the-island",
    why:
      "the island is a hole: land. Its centre is 10 mdeg of latitude (1105 m) from the nearest shore",
    run: (map) =>
      passOnly(cond(
        map,
        "curse_water_weight",
        ctx({
          units: "metric",
          seekers: [one("s1", { lon: -0.85, lat: 0.33 })],
        }),
      )),
    expected: { check: "computed", pass: false },
  },

  // Museum (Curious Explorer).
  ...([
    [999.5, true, "1 km east of museum 2: inside"],
    [1000.5, false, "1000.5 m is outside 1 km"],
  ] as const).map(([d, pass, why]): Case => ({
    id: `curious-explorer.${d}m`,
    why,
    run: (map) =>
      passOnly(cond(
        map,
        "x_curse_curious_explorer",
        ctx({
          units: "metric",
          seekers: [one("s1", direct(MUSEUM_F2, 90, d))],
        }),
        "seekers_near_museum",
      )),
    expected: { check: "computed", pass },
  })),

  // Grass-Toucher: hider far from a named street.
  ...([
    ["metric", 75.5, true, "75 m: 75.5 m from Alpha Way is far enough"],
    ["metric", 74.5, false, "74.5 m is too close"],
    ["imperial", 76.7, true, "250 ft is 76.2 m: 76.7 m is far enough"],
    ["imperial", 75.7, false, "75.7 m is inside 250 ft"],
  ] as const).map(([u, d, pass, why]): Case => ({
    id: `grass-toucher.${u}.${d}m`,
    why,
    run: (map) =>
      passOnly(cond(
        map,
        "x_curse_grass_toucher",
        ctx({ units: u, hider: fixAt(direct(ALPHA_FOOT, 90, d)) }),
      )),
    expected: { check: "computed", pass },
  })),
  {
    id: "grass-toucher.unnamed-footway-ignored",
    why:
      "the hider stands on an unnamed footway: only named streets count, so the nearest is way-04, 50 mdeg south",
    run: (map) => {
      const o = cond(
        map,
        "x_curse_grass_toucher",
        ctx({ units: "metric", hider: fixAt({ lon: 1.025, lat: 0.4 }) }),
      );
      return o.check === "computed"
        ? { pass: o.pass, street: o.facts["streetId"] }
        : summary(o);
    },
    expected: { pass: true, street: "way-04" },
  },
  {
    id: "grass-toucher.no-street-layer",
    why: "a map without a street layer cannot compute it",
    run: (map) =>
      summary(cond(
        withoutStreets(map),
        "x_curse_grass_toucher",
        ctx({ units: "metric", hider: fixAt(ALPHA_FOOT) }),
      )),
    expected: { check: "asserted", reason: "layer_unavailable" },
  },

  // Tiny Home: the hider is inside the new, halved zone.
  ...([
    ["metric", 1, 249.5, true, "r/2 = 250 m: 249.5 m is inside"],
    ["metric", 1, 250.5, false, "250.5 m is outside r/2"],
    [
      "imperial",
      1,
      200.7,
      true,
      "r/2 = 201.168 m for 1/4 mi: 200.7 m is inside",
    ],
    ["imperial", 1, 201.7, false, "201.7 m is outside r/2"],
    [
      "metric",
      1.5,
      374.5,
      true,
      "after Prosperous Home r = 750 m, half is 375 m",
    ],
    ["metric", 1.5, 375.5, false, "375.5 m is outside half of 750 m"],
  ] as const).map(([u, factor, d, pass, why]): Case => ({
    id: `tiny-home.${u}.f${factor}.${d}m`,
    why,
    run: (map) =>
      passOnly(cond(
        map,
        "x_curse_tiny_home",
        ctx({
          units: u,
          hider: fixAt(direct({ lon: 0, lat: 0.3 }, 90, d)),
          zone: { ...ZONE_M, radiusFactor: factor },
        }),
        "zone_radius",
      )),
    expected: { check: "computed", pass },
  })),
  {
    id: "tiny-home.no-zone",
    why: "without the zone the cast flow has not given the engine its input",
    run: (map) =>
      summary(cond(
        map,
        "x_curse_tiny_home",
        ctx({ units: "metric", hider: fixAt(ST_C) }),
        "zone_radius",
      )),
    expected: { check: "asserted", reason: "missing_input" },
  },

  // Mediocre Travel Agent: destination in the ring and farther from the hider.
  ...([
    [
      "metric",
      35933,
      "east",
      true,
      40000,
      "400 m east: inside the 500 m ring, farther from the hider",
    ],
    [
      "metric",
      44916,
      "east",
      true,
      50000,
      "exactly 500 m is inside the ring (inclusive)",
    ],
    [
      "metric",
      44917,
      "east",
      false,
      50001,
      "50001 cm is outside the 500 m ring",
    ],
    [
      "imperial",
      36142,
      "east",
      true,
      40233,
      "1/4 mi is 40233.6 cm: 40233 is inside the ring",
    ],
    ["imperial", 36143, "east", false, 40234, "40234 cm is outside 1/4 mi"],
    [
      "metric",
      35933,
      "west",
      false,
      40000,
      "400 m west is inside the ring but closer to the hider",
    ],
  ] as const).map(([u, k, dir, pass, cm, why]): Case => ({
    id: `mediocre-travel-agent.${u}.${dir}.${k}`,
    why,
    run: (map) => {
      const seeker = eq(1_000_000);
      const dest = dir === "east" ? eq(1_000_000 + k) : eq(1_000_000 - k);
      return summary(cond(
        map,
        "curse_mediocre_travel_agent",
        ctx({
          units: u,
          hider: HIDER_AT_ORIGIN,
          seekers: [one("s1", seeker)],
          destination: dest,
        }),
        "destination_farther_than_seekers",
      ));
    },
    expected: computed(pass, [cm]),
  })),
  {
    id: "mediocre-travel-agent.no-destination",
    why: "the hider has not picked a destination yet",
    run: (map) =>
      summary(cond(
        map,
        "curse_mediocre_travel_agent",
        ctx({
          units: "metric",
          hider: HIDER_AT_ORIGIN,
          seekers: [one("s1", eq(1_000_000))],
        }),
        "destination_farther_than_seekers",
      )),
    expected: { check: "asserted", reason: "missing_input" },
  },

  // Asserted and game-state conditions.
  {
    id: "asserted-only.shrewd-critic",
    why: "ratings are not in the map (ASSERTED_ONLY_CURSE)",
    run: (map) =>
      summary(cond(
        map,
        "x_curse_shrewd_critic",
        ctx({ units: "metric", seekers: [one("s1", eq(0))] }),
        "seekers_near_rated_place",
      )),
    expected: { check: "asserted", reason: "asserted_only" },
  },
  {
    id: "game-state.rewind",
    why: "the last question in the end game is rules state, not geometry",
    run: (map) =>
      summary(cond(
        map,
        "x_curse_rewind",
        ctx({ units: "metric" }),
        "last_question_asked_in_end_game",
      )),
    expected: { check: "asserted", reason: "game_state" },
  },
];

// ---- U-Turn ------------------------------------------------------------------

function uturn(
  seeker: P,
  hider: P,
  pattern: number | undefined,
  trail?: TrailSample[],
) {
  return (map: ConditionMap) => {
    const o = cond(
      map,
      "curse_u_turn",
      ctx({
        units: "metric",
        hider: fixAt(hider),
        seekers: [
          trail === undefined ? one("s1", seeker) : {
            id: "s1",
            samples: trail,
          },
        ],
        ...(pattern === undefined ? {} : { pattern }),
      }),
    );
    if (o.check !== "computed") return summary(o);
    return {
      check: o.check,
      pass: o.pass,
      next: o.seekers.map((s) => s.featureId),
    };
  };
}

export const UTURN_CASES: Case[] = [
  {
    id: "u-turn.east.hider-behind",
    why:
      "S1 east, seeker between Zürich HB and Wipkingen; next stop is Wipkingen (st-c). The hider is 0.3 deg west: Wipkingen is further from the hider than the seeker, so the condition holds",
    run: uturn(S1(-0.02), S1(-0.3), 0),
    expected: { check: "computed", pass: true, next: ["st-c"] },
  },
  {
    id: "u-turn.east.hider-ahead",
    why:
      "hider 0.3 deg east: Wipkingen is nearer to the hider than the seeker, so they head the right way",
    run: uturn(S1(-0.02), S1(0.3), 0),
    expected: { check: "computed", pass: false, next: ["st-c"] },
  },
  {
    id: "u-turn.local-next-is-st-b",
    why:
      "local pattern stops at Zürich HB (st-b), 0.005 deg from a hider at -0.035; the seeker at -0.06 is 0.025 away: nearer, so no",
    run: uturn(S1(-0.06), S1(-0.035), 0),
    expected: { check: "computed", pass: false, next: ["st-b"] },
  },
  {
    id: "u-turn.express-skips-st-b",
    why:
      "the express passes Zürich HB without stopping: the next stop is Wipkingen (st-c), 0.035 from the hider vs the seeker's 0.025, so yes",
    run: uturn(S1(-0.06), S1(-0.035), 1),
    expected: { check: "computed", pass: true, next: ["st-c"] },
  },
  {
    id: "u-turn.west.pattern",
    why:
      "the reverse pattern runs west: from -0.02 the next stop is Zürich HB (-0.04). The hider at 0.1 east is further from it (0.14) than from the seeker (0.12)",
    run: uturn(S1(-0.02), S1(0.1), 2),
    expected: { check: "computed", pass: true, next: ["st-b"] },
  },
  {
    id: "u-turn.end-of-line",
    why: "past the last station there is no next station: not a U-Turn",
    run: uturn(S1(0.09), S1(-0.3), 0),
    expected: { check: "computed", pass: false, next: [null] },
  },
  {
    id: "u-turn.at-a-station.next-is-the-following-one",
    why: "standing on Wipkingen, the next stop is Stadelhofen (st-d)",
    run: uturn(ST_C, S1(-0.3), 0),
    expected: { check: "computed", pass: true, next: ["st-d"] },
  },
  {
    id: "u-turn.5m-before-station-counts-as-reached",
    why:
      "5 m before Wipkingen is within the 10 m reached tolerance: next is st-d",
    run: uturn(direct(ST_C, 270, 5), S1(-0.3), 0),
    expected: { check: "computed", pass: true, next: ["st-d"] },
  },
  {
    id: "u-turn.15m-before-station-is-next",
    why: "15 m before Wipkingen it is still the next stop",
    run: uturn(direct(ST_C, 270, 15), S1(-0.3), 0),
    expected: { check: "computed", pass: true, next: ["st-c"] },
  },
  {
    id: "u-turn.pattern-not-confirmed.suggests-from-trail",
    why:
      "without a confirmed pattern the engine suggests the east patterns (local and express) from an eastbound trail",
    run: uturn(
      S1(-0.07),
      S1(-0.3),
      undefined,
      walk(S1(-0.07), 90, 20, 40, 0, 10),
    ),
    expected: { check: "asserted", reason: "missing_input", suggested: [0, 1] },
  },
  {
    id: "u-turn.hider-fix-unusable",
    why: "a confirmed pattern but no usable hider fix",
    run: (map) =>
      summary(cond(
        map,
        "curse_u_turn",
        ctx({
          units: "metric",
          hider: fixAt(S1(-0.3), { ageS: 61 }),
          seekers: [one("s1", S1(-0.02))],
          pattern: 0,
        }),
      )),
    expected: { check: "asserted", reason: "hider_fix_unusable" },
  },
];

// ---- Transit classifier -------------------------------------------------------

const classify = (samples: TrailSample[], at?: Temporal.Instant) =>
(
  map: ConditionMap,
) => {
  const c = classifyTransit(map, samples, at);
  return { state: c.state, basis: c.basis };
};

const OFF_LINE: P = { lon: -0.5, lat: 0.45 };

export const TRANSIT_CASES: Case[] = [
  {
    id: "transit.walking",
    why: "1 m/s over 50 s: median 1 m/s is below 2.5",
    run: classify(walk(OFF_LINE, 90, 1, 50, 0, 5)),
    expected: { state: "off_transit", basis: "slow" },
  },
  {
    id: "transit.train",
    why: "20 m/s: median 20 m/s is above 2.5",
    run: classify(walk(S1(-0.08), 90, 20, 50, 0, 5)),
    expected: { state: "on_transit", basis: "fast" },
  },
  {
    id: "transit.train-just-left-the-station",
    why:
      "nine slow samples, then 10 m/s on the line: median 0 but fast now and on the line",
    run: classify([
      ...walk(ST_B, 90, 0, 55, 10, 5),
      sampleAt(direct(ST_B, 90, 50), 5),
      sampleAt(direct(ST_B, 90, 100), 0),
    ]),
    expected: { state: "on_transit", basis: "on_line" },
  },
  {
    id: "transit.fast-now-but-200m-off-the-line",
    why:
      "the same trail 200 m north of the line is not on a transit line: off transit",
    run: classify(
      [
        ...walk(ST_B, 90, 0, 55, 10, 5),
        sampleAt(direct(ST_B, 90, 50), 5),
        sampleAt(direct(ST_B, 90, 100), 0),
      ].map((s) => ({ ...s, ...direct(s, 0, 200) })),
    ),
    expected: { state: "off_transit", basis: "slow" },
  },
  {
    id: "transit.activity-walking-wins",
    why: "the device says walking: off transit even at 20 m/s",
    run: classify(walk(S1(-0.08), 90, 20, 50, 0, 5, { activity: "walking" })),
    expected: { state: "off_transit", basis: "activity" },
  },
  {
    id: "transit.activity-still-wins",
    why: "the device says still: off transit",
    run: classify([sampleAt(S1(0), 0, { activity: "still" })]),
    expected: { state: "off_transit", basis: "activity" },
  },
  {
    id: "transit.activity-cycling-does-not-override",
    why: "only walking and still override the speed rule",
    run: classify(walk(S1(-0.08), 90, 20, 50, 0, 5, { activity: "cycling" })),
    expected: { state: "on_transit", basis: "fast" },
  },
  {
    id: "transit.speed-2.5-is-on-transit",
    why:
      "the walking limit is exclusive: a median of exactly 2.5 m/s is not below it",
    run: classify(
      [0, 5, 10].map((a) => sampleAt(OFF_LINE, a, { speedMps: 2.5 })),
    ),
    expected: { state: "on_transit", basis: "fast" },
  },
  {
    id: "transit.speed-2.49-is-off-transit",
    why: "2.49 m/s is below 2.5",
    run: classify(
      [0, 5, 10].map((a) => sampleAt(OFF_LINE, a, { speedMps: 2.49 })),
    ),
    expected: { state: "off_transit", basis: "slow" },
  },
  {
    id: "transit.single-sample-without-speed",
    why: "one sample has no speed: unknown",
    run: classify([sampleAt(OFF_LINE, 0)]),
    expected: { state: "unknown", basis: "insufficient" },
  },
  {
    id: "transit.single-sample-with-speed",
    why: "a device speed is enough alone",
    run: classify([sampleAt(OFF_LINE, 0, { speedMps: 1 })]),
    expected: { state: "off_transit", basis: "slow" },
  },
  {
    id: "transit.no-samples",
    why: "nothing to classify",
    run: classify([]),
    expected: { state: "unknown", basis: "insufficient" },
  },
  {
    id: "transit.window-excludes-60s",
    why:
      "a slow sample exactly 60 s old is outside the window (60 s are excluded): median 4 m/s, on transit. Counted, the median would be 2.",
    run: classify([
      sampleAt(OFF_LINE, 60, { speedMps: 0 }),
      sampleAt(OFF_LINE, 0, { speedMps: 4 }),
    ]),
    expected: { state: "on_transit", basis: "fast" },
  },
  {
    id: "transit.old-slow-samples-are-ignored",
    why: "stationary until 65 s ago, then 20 m/s: only the last 60 s count",
    run: classify([
      ...[120, 100, 80, 65].map((a) => sampleAt(OFF_LINE, a, { speedMps: 0 })),
      ...[40, 30, 20, 10, 0].map((a) =>
        sampleAt(OFF_LINE, a, { speedMps: 20 })
      ),
    ]),
    expected: { state: "on_transit", basis: "fast" },
  },
  {
    id: "transit.inaccurate-samples-are-ignored",
    why:
      "a fast sample with 80 m accuracy does not count; the accurate slow ones decide",
    run: classify([
      ...walk(OFF_LINE, 90, 1, 30, 5, 5),
      sampleAt(OFF_LINE, 0, { accuracyM: 80, speedMps: 30 }),
    ]),
    expected: { state: "off_transit", basis: "slow" },
  },
  {
    id: "transit.as-of-an-earlier-instant",
    why: "classified as of 30 s ago, before the train started: off transit",
    run: classify(
      [
        ...walk(OFF_LINE, 90, 0, 90, 35, 5),
        ...walk(OFF_LINE, 90, 20, 30, 0, 5),
      ],
      NOW.subtract({ seconds: 35 }),
    ),
    expected: { state: "off_transit", basis: "slow" },
  },
];

// ---- In-zone classifier ---------------------------------------------------------

const zone = (
  z: ZoneSpec,
  u: UnitSystem,
  k: number,
  acc?: number,
) =>
(_map: ConditionMap) => {
  const r = classifyInZone(z, u, eq(k), acc);
  return { state: r.state, cm: r.distanceCm, inside: r.inside };
};

export const ZONE_CASES: Case[] = [
  {
    id: "zone.metric.edge-is-inside",
    why: "500 m: 50000 cm is on the edge, inside (inclusive)",
    run: zone(ZONE_EQ, "metric", 44916),
    expected: { state: "near_edge", cm: 50000, inside: true },
  },
  {
    id: "zone.metric.1cm-outside",
    why: "50001 cm is outside 500 m",
    run: zone(ZONE_EQ, "metric", 44917),
    expected: { state: "outside", cm: 50001, inside: false },
  },
  {
    id: "zone.imperial.inside",
    why: "1/4 mi is 40233.6 cm: 40233 is inside",
    run: zone(ZONE_EQ, "imperial", 36142),
    expected: { state: "near_edge", cm: 40233, inside: true },
  },
  {
    id: "zone.imperial.outside",
    why: "40234 cm is outside 40233.6",
    run: zone(ZONE_EQ, "imperial", 36143),
    expected: { state: "outside", cm: 40234, inside: false },
  },
  {
    id: "zone.near-edge.margin-25m",
    why: "at 475 m (47500 cm) exactly, the margin 25 m is not exceeded: inside",
    run: zone(ZONE_EQ, "metric", 42670),
    expected: { state: "inside", cm: 47500, inside: true },
  },
  {
    id: "zone.near-edge.1cm-past-margin",
    why: "47501 cm is past r - 25 m: near edge",
    run: zone(ZONE_EQ, "metric", 42671),
    expected: { state: "near_edge", cm: 47501, inside: true },
  },
  {
    id: "zone.near-edge.accuracy-widens-the-margin",
    why: "a 60 m accuracy gives a 60 m margin: 475 m is near the edge",
    run: zone(ZONE_EQ, "metric", 42670, 60),
    expected: { state: "near_edge", cm: 47500, inside: true },
  },
];

// ---- End game ------------------------------------------------------------------------

const START_IN: P = direct(S1(0), 90, 100);

function endGame(
  seekers: { id: string; samples: TrailSample[] }[],
) {
  return (map: ConditionMap) => {
    const r = detectEndGame(map, {
      zone: ZONE_M,
      units: "metric",
      now: NOW,
      seekers,
    });
    return {
      seekers: r.seekers.map((s) => ({
        id: s.seekerId,
        status: s.status,
        for: s.offTransitFor?.toString() ?? null,
      })),
      detected: r.detected === null ? null : {
        id: r.detected.seekerId,
        for: r.detected.offTransitFor.toString(),
        ready: r.detected.ready,
      },
      manual: r.needsManualDeclaration,
    };
  };
}

export const ENDGAME_CASES: Case[] = [
  {
    id: "end-game.walking-inside-45s",
    why:
      "samples every 5 s from 50 s ago. The first has no speed, so the streak starts at 45 s ago: 45 s",
    run: endGame([{ id: "a", samples: walk(START_IN, 90, 1, 50, 0, 5) }]),
    expected: {
      seekers: [{ id: "a", status: "inside_off_transit", for: "PT45S" }],
      detected: { id: "a", for: "PT45S", ready: true },
      manual: false,
    },
  },
  {
    id: "end-game.exactly-30s-is-ready",
    why:
      "one sample a second: the streak starts 30 s ago, PT30S, equal to the debounce",
    run: endGame([{ id: "a", samples: walk(START_IN, 90, 1, 31, 0, 1) }]),
    expected: {
      seekers: [{ id: "a", status: "inside_off_transit", for: "PT30S" }],
      detected: { id: "a", for: "PT30S", ready: true },
      manual: false,
    },
  },
  {
    id: "end-game.29s-is-not-ready",
    why: "29 s is below the 30 s debounce",
    run: endGame([{ id: "a", samples: walk(START_IN, 90, 1, 30, 0, 1) }]),
    expected: {
      seekers: [{ id: "a", status: "inside_off_transit", for: "PT29S" }],
      detected: { id: "a", for: "PT29S", ready: false },
      manual: false,
    },
  },
  {
    id: "end-game.longest-streak-wins",
    why: "two seekers inside: the 45 s streak is reported, not the 15 s one",
    run: endGame([
      { id: "b", samples: walk(START_IN, 90, 1, 20, 0, 5) },
      { id: "a", samples: walk(START_IN, 90, 1, 50, 0, 5) },
    ]),
    expected: {
      seekers: [
        { id: "a", status: "inside_off_transit", for: "PT45S" },
        { id: "b", status: "inside_off_transit", for: "PT15S" },
      ],
      detected: { id: "a", for: "PT45S", ready: true },
      manual: false,
    },
  },
  {
    id: "end-game.equal-streaks-lowest-id",
    why: "equal streaks: the lower id is named",
    run: endGame([
      { id: "z", samples: walk(START_IN, 90, 1, 50, 0, 5) },
      { id: "m", samples: walk(START_IN, 90, 1, 50, 0, 5) },
    ]),
    expected: {
      seekers: [
        { id: "m", status: "inside_off_transit", for: "PT45S" },
        { id: "z", status: "inside_off_transit", for: "PT45S" },
      ],
      detected: { id: "m", for: "PT45S", ready: true },
      manual: false,
    },
  },
  {
    id: "end-game.outside-the-zone",
    why: "walking 800 m from the station: outside the 500 m zone",
    run: endGame([{
      id: "a",
      samples: walk(direct(S1(0), 90, 800), 90, 1, 50, 0, 5),
    }]),
    expected: {
      seekers: [{ id: "a", status: "outside_zone", for: null }],
      detected: null,
      manual: false,
    },
  },
  {
    id: "end-game.on-a-train-through-the-zone",
    why: "inside the zone at 20 m/s: on transit, no end game",
    run: endGame([{
      id: "a",
      samples: walk(direct(S1(0), 270, 200), 90, 20, 20, 0, 5),
    }]),
    expected: {
      seekers: [{ id: "a", status: "on_transit", for: null }],
      detected: null,
      manual: false,
    },
  },
  {
    id: "end-game.stale-fix-needs-manual-declaration",
    why:
      "the only seeker's fix is 61 s old: nothing to decide on, the hider declares",
    run: endGame([{ id: "a", samples: [sampleAt(START_IN, 61)] }]),
    expected: {
      seekers: [{ id: "a", status: "no_usable_fix", for: null }],
      detected: null,
      manual: true,
    },
  },
  {
    id: "end-game.no-seekers",
    why: "no seeker tracks at all",
    run: endGame([]),
    expected: { seekers: [], detected: null, manual: true },
  },
  {
    id: "end-game.gap-breaks-the-streak",
    why:
      "walking inside, then 140 s without a fix, then 40 s more: the streak restarts at the first sample after the gap (PT40S, not PT160S+)",
    run: endGame([{
      id: "a",
      samples: [
        ...walk(START_IN, 90, 1, 200, 180, 5),
        ...walk(START_IN, 90, 1, 40, 0, 5),
      ],
    }]),
    expected: {
      seekers: [{ id: "a", status: "inside_off_transit", for: "PT40S" }],
      detected: { id: "a", for: "PT40S", ready: true },
      manual: false,
    },
  },
  {
    id: "end-game.train-then-walking",
    why:
      "20 m/s until 30 s ago, then walking with activity recognition: the streak starts at the first walking sample, 25 s ago",
    run: endGame([{
      id: "a",
      samples: [
        ...walk(direct(S1(0), 270, 450), 90, 20, 60, 30, 5),
        ...walk(direct(S1(0), 90, 150), 90, 1, 25, 0, 5, {
          activity: "walking",
        }),
      ],
    }]),
    expected: {
      seekers: [{ id: "a", status: "inside_off_transit", for: "PT25S" }],
      detected: { id: "a", for: "PT25S", ready: false },
      manual: false,
    },
  },
  {
    id: "end-game.leaves-the-zone-in-the-last-sample",
    why:
      "inside and walking, but the latest sample is 600 m out: outside, no streak",
    run: endGame([{
      id: "a",
      samples: [
        ...walk(START_IN, 90, 1, 50, 5, 5),
        sampleAt(direct(S1(0), 90, 600), 0),
      ],
    }]),
    expected: {
      seekers: [{ id: "a", status: "outside_zone", for: null }],
      detected: null,
      manual: false,
    },
  },
];

// ---- Time Trap pass-through ---------------------------------------------------------------

const passThrough =
  (samples: TrailSample[], stationId = "st-b") => (map: ConditionMap) => {
    const r = detectPassThrough(map, stationId, [{ id: "s1", samples }]);
    return {
      passed: r.passed,
      evidence: r.evidence.map((e) =>
        e.kind === "near_sample"
          ? { kind: e.kind }
          : { kind: e.kind, pattern: e.pattern }
      ),
    };
  };

export const PASS_THROUGH_CASES: Case[] = [
  {
    id: "time-trap.sample-99.5m-from-station",
    why: "a sample within 100 m of Zürich HB is a visit",
    run: passThrough([sampleAt(direct(ST_B, 0, 99.5), 5)]),
    expected: { passed: true, evidence: [{ kind: "near_sample" }] },
  },
  {
    id: "time-trap.sample-100.5m-from-station",
    why: "100.5 m is outside the visit distance, and one sample has no segment",
    run: passThrough([sampleAt(direct(ST_B, 0, 100.5), 5)]),
    expected: { passed: false, evidence: [] },
  },
  {
    id: "time-trap.express-passes-without-stopping",
    why:
      "samples 40 s apart on either side of Zürich HB, travelling east. Local (0) and express (1) both list the station, so both match; the express does not stop there (stops: 10101)",
    run: passThrough([sampleAt(S1(-0.06), 70), sampleAt(S1(-0.02), 30)]),
    expected: {
      passed: true,
      evidence: [
        { kind: "along_pattern", pattern: 0 },
        { kind: "along_pattern", pattern: 1 },
      ],
    },
  },
  {
    id: "time-trap.westbound-matches-only-the-reverse-pattern",
    why:
      "the same samples in the other order run west: only pattern 2 (Bad-Ragaz to Central) goes that way",
    run: passThrough([sampleAt(S1(-0.02), 70), sampleAt(S1(-0.06), 30)]),
    expected: {
      passed: true,
      evidence: [{ kind: "along_pattern", pattern: 2 }],
    },
  },
  {
    id: "time-trap.gap-over-60s",
    why:
      "61 s between the two samples is a gap without usable fixes: no segment",
    run: passThrough([sampleAt(S1(-0.06), 91), sampleAt(S1(-0.02), 30)]),
    expected: { passed: false, evidence: [] },
  },
  {
    id: "time-trap.gap-of-60s",
    why: "60 s is still accepted (inclusive)",
    run: passThrough([sampleAt(S1(-0.06), 90), sampleAt(S1(-0.02), 30)]),
    expected: {
      passed: true,
      evidence: [
        { kind: "along_pattern", pattern: 0 },
        { kind: "along_pattern", pattern: 1 },
      ],
    },
  },
  {
    id: "time-trap.40m-off-the-line",
    why:
      "40 m from the shape is beyond the 30 m on-line distance, and 2 km from the station",
    run: passThrough([
      sampleAt(direct(S1(-0.06), 0, 40), 70),
      sampleAt(direct(S1(-0.02), 0, 40), 30),
    ]),
    expected: { passed: false, evidence: [] },
  },
  {
    id: "time-trap.25m-off-the-line",
    why: "25 m from the shape is on it",
    run: passThrough([
      sampleAt(direct(S1(-0.06), 0, 25), 70),
      sampleAt(direct(S1(-0.02), 0, 25), 30),
    ]),
    expected: {
      passed: true,
      evidence: [
        { kind: "along_pattern", pattern: 0 },
        { kind: "along_pattern", pattern: 1 },
      ],
    },
  },
  {
    id: "time-trap.both-samples-on-the-same-side",
    why: "both east of the station: the station is not between them",
    run: passThrough([sampleAt(S1(-0.02), 70), sampleAt(S1(0.02), 30)]),
    expected: { passed: false, evidence: [] },
  },
  {
    id: "time-trap.inaccurate-sample-ignored",
    why: "a sample at the station with 80 m accuracy is not trusted",
    run: passThrough([sampleAt(ST_B, 5, { accuracyM: 80 })]),
    expected: { passed: false, evidence: [] },
  },
];

// ---- Pattern suggestion ---------------------------------------------------------------------

const suggest = (samples: TrailSample[]) => (map: ConditionMap) =>
  suggestPatterns(map, samples).map((f) => f.pattern);

export const SUGGEST_CASES: Case[] = [
  {
    id: "patterns.eastbound-trail",
    why:
      "800 m east along S1: local and express (equal progress, lowest index first); the westbound pattern runs the other way",
    run: suggest(walk(S1(-0.07), 90, 20, 40, 0, 10)),
    expected: [0, 1],
  },
  {
    id: "patterns.westbound-trail",
    why: "the same trail westbound fits only pattern 2",
    run: suggest(walk(S1(-0.02), 270, 20, 40, 0, 10)),
    expected: [2],
  },
  {
    id: "patterns.walking-off-the-line",
    why: "a trail 2 km from any line fits nothing",
    run: suggest(walk(OFF_LINE, 90, 20, 40, 0, 10)),
    expected: [],
  },
  {
    id: "patterns.too-short",
    why: "30 m of movement is below the 50 m minimum progress",
    run: suggest(walk(S1(-0.07), 90, 1, 30, 0, 10)),
    expected: [],
  },
  {
    id: "patterns.single-sample",
    why: "one sample has no direction",
    run: suggest([sampleAt(S1(-0.07), 0)]),
    expected: [],
  },
];

// ---- Next stop -------------------------------------------------------------------------------

export const NEXT_STOP_CASES: Case[] = [
  {
    id: "next-stop.express-at-st-a",
    why:
      "at the first station, the next stop of the express (10101) is st-c, skipping st-b",
    run: (map) => nextStopOnPattern(map, 1, S1(-0.08))?.stationId ?? null,
    expected: "st-c",
  },
  {
    id: "next-stop.express-between-a-and-c",
    why: "between st-a and st-c the express passes st-b: next stop is st-c",
    run: (map) => nextStopOnPattern(map, 1, S1(-0.06))?.stationId ?? null,
    expected: "st-c",
  },
  {
    id: "zone.radii-are-exact",
    why:
      "zone radii are exact: 1/4 mi 40233.6 cm, 500 m 50000 cm, halves and 1.5x",
    run: () => [
      zoneRadiusCm(ZONE_M, "imperial"),
      zoneRadiusCm(ZONE_M, "metric"),
      zoneRadiusCm({ ...ZONE_M, radiusFactor: 0.5 }, "metric"),
      zoneRadiusCm({ ...ZONE_M, radiusFactor: 1.5 }, "metric"),
      zoneRadiusCm({ ...ZONE_M, baseRadius: HIDING_ZONE_RADIUS.L }, "imperial"),
    ],
    expected: [40233.6, 50000, 25000, 75000, 80467.2],
  },
];

export const ALL_CASES: Case[] = [
  ...CONDITION_CASES,
  ...UTURN_CASES,
  ...TRANSIT_CASES,
  ...ZONE_CASES,
  ...ENDGAME_CASES,
  ...PASS_THROUGH_CASES,
  ...SUGGEST_CASES,
  ...NEXT_STOP_CASES,
];
