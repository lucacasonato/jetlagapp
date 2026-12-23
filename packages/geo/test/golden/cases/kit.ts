// Point-category cases shared by matching and measuring (02 §4.2.2).
//
// Every kit category has f1 (cx-10, cy), f2 (cx+10, cy), f3 (cx, cy-25), and
// for some categories more features that sit far from the test points below
// (see map.ts). All points are given relative to the kit centre (cx, cy), in
// mdeg. 1 mdeg east = 111.32 m, 1 mdeg north = 110.57 m.
//
//   A0     (-12,  +2)  seeker anchor: nearest f1 at (2, 2) mdeg = 313.8 m
//   Afar   (+12,  +2)  seeker anchor: nearest f2, 313.8 m
//   Hsame  ( -6,  +8)  nearest f1: (4, 8) mdeg = 990.4 m; f2 is 1988.6 m away
//   Hdiff  ( +7,  +5)  nearest f2: (3, 5) mdeg = 645.9 m; f1 is 1971 m away
//   Hbis   (  0,  +5)  on the bisector x = cx: f1 and f2 both 1242.9 m
//   Hclose (-10,  +1)  110.6 m from f1
//   Hfar   (+40,   0)  nearest f2: 30 mdeg = 3339.6 m
//   Hmir   (+12,  +2)  mirror image of A0 across x = cx: 313.8 m from f2
//   Hborder(-10, +2.8) 309.6 m from f1, 4.2 m closer than A0
//
// Matching (nearest feature of A vs of H, ties to the lowest id):
//   A0 vs Hsame  -> f1 vs f1 -> yes
//   A0 vs Hdiff  -> f1 vs f2 -> no
//   A0 vs Hbis   -> f1 vs (tie f1/f2 -> f1) -> yes
//   Afar vs Hbis -> f2 vs f1 -> no
// Measuring (dH vs dA, equal is "closer", 01 Q-RULE-10):
//   A0, Hclose: 110.6 <= 313.8 -> closer
//   A0, Hfar:   3339.6 > 313.8 -> further
//   A0, Hmir:   313.8 = 313.8 exactly (mirror) -> closer
import type {
  DistanceCheck,
  GoldenCase,
  MatchingId,
  MeasuringId,
  PointE7,
} from "../types.ts";
import { KIT_CENTERS, KIT_PREFIX, type KitCategory } from "../map.ts";
import { common, hider, mdeg, seeker } from "./helpers.ts";

export function kitPoint(cat: KitCategory, dx: number, dy: number): PointE7 {
  const [cx, cy] = KIT_CENTERS[cat];
  return mdeg(cx + dx, cy + dy);
}

/** Feature `n` (1-based) of a kit, for checks. */
function feature(cat: KitCategory, n: number): PointE7 {
  const [cx, cy] = KIT_CENTERS[cat];
  const rel: [number, number][] = [[-10, 0], [10, 0], [0, -25]];
  return mdeg(cx + rel[n - 1]![0], cy + rel[n - 1]![1]);
}

type KitMatchingId = Exclude<
  MatchingId,
  "matching.station_name_length" | "matching.transit_line"
>;

const MATCHING_KITS: [KitCategory, KitMatchingId][] = [
  ["mountain", "matching.mountain"],
  ["park", "matching.park"],
  ["amusement_park", "matching.amusement_park"],
  ["zoo", "matching.zoo"],
  ["golf_course", "matching.golf_course"],
  ["movie_theater", "matching.movie_theater"],
  ["hospital", "matching.hospital"],
  ["library", "matching.library"],
  ["foreign_consulate", "matching.foreign_consulate"],
  ["museum", "matching.museum"],
];

const MEASURING_KITS: [KitCategory, MeasuringId][] = [
  ["mountain", "measuring.mountain"],
  ["park", "measuring.park"],
  ["amusement_park", "measuring.amusement_park"],
  ["zoo", "measuring.zoo"],
  ["golf_course", "measuring.golf_course"],
  ["movie_theater", "measuring.movie_theater"],
  ["hospital", "measuring.hospital"],
  ["library", "measuring.library"],
  ["foreign_consulate", "measuring.foreign_consulate"],
  ["museum", "measuring.museum"],
  ["rail_station", "measuring.rail_station"],
];

const chk = (from: PointE7, to: PointE7, meters: number): DistanceCheck => ({
  from,
  to,
  meters,
  tolM: 1,
});

export function kitMatchingCases(): GoldenCase[] {
  const out: GoldenCase[] = [];
  for (const [cat, question] of MATCHING_KITS) {
    const p = KIT_PREFIX[cat];
    const A0 = kitPoint(cat, -12, 2);
    const Afar = kitPoint(cat, 12, 2);
    const mk = (
      suffix: string,
      a: PointE7,
      h: PointE7,
      answer: "yes" | "no",
      why: string,
      checks: DistanceCheck[],
      tags: GoldenCase["tags"],
    ): GoldenCase => ({
      id: `${question}.${suffix}`,
      spec: "02 §4.2.2 matching POI; 01 §4.4.1",
      tags,
      input: { ...common("metric", hider(h)), question, anchor: seeker(a) },
      expected: { status: "answer", answer },
      why,
      checks,
    });
    const Hsame = kitPoint(cat, -6, 8);
    const Hdiff = kitPoint(cat, 7, 5);
    const Hbis = kitPoint(cat, 0, 5);
    out.push(
      mk(
        "same",
        A0,
        Hsame,
        "yes",
        `seekers' nearest ${p}-1 (313.8 m), hider's nearest ${p}-1 (990.4 m)`,
        [chk(A0, feature(cat, 1), 313.8), chk(Hsame, feature(cat, 1), 990.4)],
        ["basic"],
      ),
      mk(
        "different",
        A0,
        Hdiff,
        "no",
        `seekers' nearest ${p}-1, hider's nearest ${p}-2 (645.9 m; ${p}-1 is 1971 m)`,
        [
          chk(Hdiff, feature(cat, 2), 645.9),
          chk(Hdiff, feature(cat, 1), 1971.0),
        ],
        ["basic"],
      ),
      mk(
        "tie-lower-id-yes",
        A0,
        Hbis,
        "yes",
        `hider is 1242.9 m from both ${p}-1 and ${p}-2 (equal): the lower id ${p}-1 wins, same as the seekers'`,
        [
          chk(Hbis, feature(cat, 1), 1242.9),
          chk(Hbis, feature(cat, 2), 1242.9),
        ],
        ["tie"],
      ),
      mk(
        "tie-lower-id-no",
        Afar,
        Hbis,
        "no",
        `hider tie resolves to ${p}-1; the seekers' nearest is ${p}-2`,
        [chk(Afar, feature(cat, 2), 313.8)],
        ["tie"],
      ),
    );
  }
  return out;
}

export function kitMeasuringCases(): GoldenCase[] {
  const out: GoldenCase[] = [];
  for (const [cat, question] of MEASURING_KITS) {
    const A0 = kitPoint(cat, -12, 2);
    const f1 = feature(cat, 1);
    const f2 = feature(cat, 2);
    const mk = (
      suffix: string,
      h: PointE7,
      answer: "closer" | "further",
      borderline: boolean,
      why: string,
      checks: DistanceCheck[],
      tags: GoldenCase["tags"],
    ): GoldenCase => ({
      id: `${question}.${suffix}`,
      spec: "02 §4.2.2 measuring POI; 01 §4.4.2; 01 Q-RULE-10",
      tags,
      input: { ...common("metric", hider(h)), question, anchor: seeker(A0) },
      expected: { status: "answer", answer, borderline },
      why,
      checks,
    });
    const Hclose = kitPoint(cat, -10, 1);
    const Hfar = kitPoint(cat, 40, 0);
    const Hmir = kitPoint(cat, 12, 2);
    out.push(
      mk(
        "closer",
        Hclose,
        "closer",
        false,
        "hider 110.6 m from its nearest, seekers 313.8 m from theirs",
        [chk(A0, f1, 313.8), chk(Hclose, f1, 110.6)],
        ["basic"],
      ),
      mk(
        "further",
        Hfar,
        "further",
        false,
        "hider 3339.6 m from its nearest (f2), seekers 313.8 m",
        [chk(Hfar, f2, 3339.6)],
        ["basic"],
      ),
      mk(
        "tie-is-closer",
        Hmir,
        "closer",
        true,
        "H is the mirror image of A across the kit axis: both 313.8 m from their nearest; equal is closer (Q-RULE-10); margin 0 < accuracy so borderline",
        [chk(Hmir, f2, 313.8)],
        ["tie", "borderline"],
      ),
    );
  }
  // Borderline without a tie, museum only.
  const cat: KitCategory = "museum";
  const A0 = kitPoint(cat, -12, 2);
  const Hb = kitPoint(cat, -10, 2.8);
  out.push({
    id: "measuring.museum.borderline-closer",
    spec: "05 §2.5.2 borderline (|dH - dA| < accH + accA); 02 §4.2.2",
    tags: ["borderline"],
    input: {
      ...common("metric", hider(Hb)),
      question: "measuring.museum",
      anchor: seeker(A0),
    },
    expected: { status: "answer", answer: "closer", borderline: true },
    why:
      "hider 309.6 m, seekers 313.8 m: closer by 4.2 m, below the combined accuracy 5 + 5 m",
    checks: [chk(Hb, feature(cat, 1), 309.6), chk(A0, feature(cat, 1), 313.8)],
  });
  return out;
}
