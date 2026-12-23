// Matching (02 §4.2.2; 01 §4.4.1). "yes" iff the seekers' side and the hider's
// side resolve to the same feature. Point categories: nearest by distance to
// the representative point, ties to the lowest id (kit.ts). Admin divisions
// and landmass: containing polygon, boundary points to the lowest id within
// 0.5 m. Street: nearest street entity. Station name length and transit line
// compare the hider's locked station.
//
// Coordinates are (x, y) in mdeg unless written as raw `[lonE7, latE7]`;
// 1 mdeg = 10000 units. See map.ts for the layout.
import type { GoldenCase, MatchingId, PointE7, Tag } from "../types.ts";
import { PATTERN } from "../map.ts";
import { common, hider, mdeg, seeker } from "./helpers.ts";
import { kitMatchingCases, kitPoint } from "./kit.ts";

type Opts = {
  tags?: Tag[];
  note?: string;
  unavailable?: boolean;
  accuracyM?: number;
};

function m(
  id: string,
  question: Exclude<
    MatchingId,
    "matching.station_name_length" | "matching.transit_line"
  >,
  a: PointE7,
  h: PointE7,
  answer: "yes" | "no" | "null",
  why: string,
  o: Opts = {},
): GoldenCase {
  return {
    id: `${question}.${id}`,
    spec: "02 §4.2.2 matching; 01 §4.4.1",
    tags: o.tags ?? ["basic"],
    input: {
      ...common("metric", hider(h, o)),
      question,
      anchor: seeker(a),
    },
    expected: o.unavailable
      ? { status: "location_unavailable" }
      : { status: "answer", answer },
    why,
    ...(o.note ? { note: o.note } : {}),
  };
}

export const matchingCases: GoldenCase[] = [
  ...kitMatchingCases(),

  // ---- point categories: special cases ----
  m(
    "icon-not-area",
    "matching.park",
    kitPoint("park", -12, 2),
    kitPoint("park", 3, -8),
    "no",
    "hider may stand inside the big park of park-1, but the rules measure to icons: nearest is park-2 (1179 m, park-1 is 1696 m)",
    { note: "01 §4.4.1 / rules: distance is measured to the map icon" },
  ),
  m(
    "empty-category",
    "matching.commercial_airport",
    mdeg(0, 300),
    mdeg(-700, 400),
    "null",
    "the map has no commercial airport inside the border: null counts as answered",
    { tags: ["null"] },
  ),
  m(
    "empty-category",
    "matching.aquarium",
    mdeg(0, 300),
    mdeg(-700, 400),
    "null",
    "the map has no aquarium: null",
    { tags: ["null"] },
  ),
  m(
    "fix-inaccurate",
    "matching.museum",
    kitPoint("museum", -12, 2),
    kitPoint("museum", -6, 8),
    "yes",
    "hider fix accuracy 50.01 m > FIX_MAX_ACCURACY 50 m: no usable fix, the hider asserts",
    { accuracyM: 50.01, tags: ["fix"], unavailable: true },
  ),

  // ---- admin divisions ----
  // L1: d1-a is x < 0, d1-b is x > 0, shared boundary x = 0.
  m(
    "same",
    "matching.admin_1",
    mdeg(-300, 200),
    mdeg(-700, 400),
    "yes",
    "both in d1-a (x < 0)",
  ),
  m(
    "different",
    "matching.admin_1",
    mdeg(-300, 200),
    mdeg(300, 200),
    "no",
    "A in d1-a, H in d1-b",
  ),
  m(
    "on-boundary-lower-id",
    "matching.admin_1",
    mdeg(-300, 200),
    [0, 3_000_000],
    "yes",
    "H exactly on x = 0 (shared by d1-a and d1-b): lower id d1-a, same as A",
    { tags: ["boundary", "tie"] },
  ),
  m(
    "on-boundary-lower-id-other-side",
    "matching.admin_1",
    mdeg(300, 200),
    [0, 3_000_000],
    "no",
    "H on x = 0 belongs to d1-a, A is in d1-b",
    { tags: ["boundary", "tie"] },
  ),
  // 44 units = 4.4e-6 deg = 0.490 m east of the boundary; 46 units = 0.512 m.
  m(
    "within-0.5m-of-boundary",
    "matching.admin_1",
    mdeg(-300, 200),
    [44, 3_000_000],
    "yes",
    "H is 0.49 m inside d1-b but within 0.5 m of the shared boundary: lower id d1-a",
    { tags: ["boundary"] },
  ),
  m(
    "beyond-0.5m-of-boundary",
    "matching.admin_1",
    mdeg(300, 200),
    [46, 3_000_000],
    "yes",
    "H is 0.51 m east of the boundary: really in d1-b, same as A",
    { tags: ["boundary"] },
  ),
  m(
    "beyond-0.5m-of-boundary-no",
    "matching.admin_1",
    mdeg(-300, 200),
    [46, 3_000_000],
    "no",
    "H 0.51 m east of the boundary is in d1-b, A is in d1-a",
    { tags: ["boundary"] },
  ),
  // L2: four quadrants, boundaries x = 0 and y = 0 (the equator).
  m(
    "same",
    "matching.admin_2",
    mdeg(-300, 200),
    mdeg(-700, 400),
    "yes",
    "both in d2-a",
  ),
  m(
    "different",
    "matching.admin_2",
    mdeg(-300, 200),
    mdeg(-300, -200),
    "no",
    "A in d2-a (north west), H in d2-c (south west)",
  ),
  m(
    "on-boundary-lower-id",
    "matching.admin_2",
    mdeg(-300, 200),
    [-3_000_000, 0],
    "yes",
    "H on y = 0 between d2-a and d2-c: lower id d2-a, same as A",
    { tags: ["boundary", "tie"] },
  ),
  // L3: three columns split at x = -500 and x = 500.
  m(
    "same",
    "matching.admin_3",
    mdeg(-300, 100),
    mdeg(200, 300),
    "yes",
    "both in d3-b (x -500..500)",
  ),
  m(
    "different",
    "matching.admin_3",
    mdeg(-300, 100),
    mdeg(600, 100),
    "no",
    "A in d3-b, H in d3-c",
  ),
  // L4: only two wards, x -100..100, y 200..400.
  m(
    "same",
    "matching.admin_4",
    mdeg(-50, 300),
    mdeg(-20, 250),
    "yes",
    "both in d4-a (Altstadt)",
  ),
  m(
    "different",
    "matching.admin_4",
    mdeg(-50, 300),
    mdeg(50, 300),
    "no",
    "d4-a vs d4-b",
  ),
  m(
    "one-side-covered",
    "matching.admin_4",
    mdeg(-50, 300),
    mdeg(-300, 200),
    "no",
    "A in d4-a, H outside every ward: exactly one side present is no (02 §4.2.2)",
    { tags: ["null"] },
  ),
  m(
    "neither-covered",
    "matching.admin_4",
    mdeg(-300, 200),
    mdeg(-400, 300),
    "null",
    "neither point is inside a ward: null",
    { tags: ["null"] },
  ),
  m(
    "on-boundary-lower-id",
    "matching.admin_4",
    mdeg(-50, 300),
    [0, 3_000_000],
    "yes",
    "H on x = 0 between d4-a and d4-b: lower id d4-a",
    { tags: ["boundary", "tie"] },
  ),

  // ---- landmass ----
  // lm-a = north land plus the island in Mirror Lake (merged), lm-b = south
  // land, the sea between is water: a point on water snaps to the nearest landmass.
  m(
    "same-land",
    "matching.landmass",
    mdeg(0, 300),
    mdeg(-700, 400),
    "yes",
    "both on lm-a",
  ),
  m(
    "other-land",
    "matching.landmass",
    mdeg(0, 300),
    mdeg(0, -300),
    "no",
    "lm-a vs lm-b",
  ),
  m(
    "enclosed-island",
    "matching.landmass",
    mdeg(0, 300),
    mdeg(-850, 330),
    "yes",
    "H is on the island inside Mirror Lake, enclosed by lm-a: merged into lm-a (rules: enclosed counts as a match)",
    { note: "02 §4.2.2: enclosed islands merged into the parent in the layer" },
  ),
  m(
    "water-snaps-to-nearest",
    "matching.landmass",
    mdeg(0, 300),
    mdeg(0, -100),
    "no",
    "H is in the sea 50 mdeg (5.5 km) from lm-b and 250 mdeg from lm-a: snaps to lm-b",
  ),
  m(
    "water-snaps-to-nearest-yes",
    "matching.landmass",
    mdeg(0, 300),
    mdeg(300, 100),
    "yes",
    "H in the sea 50 mdeg from lm-a: snaps to lm-a",
  ),
  m(
    "lake-water",
    "matching.landmass",
    mdeg(0, 300),
    mdeg(-820, 310),
    "yes",
    "H in Mirror Lake: nearest landmass is lm-a (lake shore, or the island which is lm-a)",
  ),
  m(
    "water-tie-lower-id",
    "matching.landmass",
    mdeg(0, 300),
    [0, 0],
    "yes",
    "H on the equator is 150 mdeg from both lm-a and lm-b (mirror images): lower id lm-a, same as A",
    { tags: ["tie"] },
  ),
  m(
    "water-tie-lower-id-no",
    "matching.landmass",
    mdeg(0, -300),
    [0, 0],
    "no",
    "same tie resolves to lm-a, A is on lm-b",
    { tags: ["tie"] },
  ),

  // ---- street or path ----
  // way-01 + way-02 are one street "Jet Lag St" (joined, same name); way-03
  // "Jet Lag St East" is a different street; way-04 is another "Jet Lag St"
  // not connected to them. See map.ts.
  m(
    "same-street-two-ways",
    "matching.street_or_path",
    mdeg(1020, 302),
    mdeg(1080, 298),
    "yes",
    "A nearest way-01, H nearest way-02: connected ways with the same name are one street",
  ),
  m(
    "name-change-ends-street",
    "matching.street_or_path",
    mdeg(1080, 302),
    mdeg(1130, 298),
    "no",
    "way-02 'Jet Lag St' vs way-03 'Jet Lag St East': a name change ends the street",
  ),
  m(
    "same-name-not-connected",
    "matching.street_or_path",
    mdeg(1020, 302),
    mdeg(1020, 348),
    "no",
    "way-04 has the same name but is not connected: a different street",
  ),
  m(
    "junction-different-names",
    "matching.street_or_path",
    mdeg(1052, 270),
    mdeg(1070, 302),
    "no",
    "A is on Cross Rd (way-05), H on Jet Lag St: they meet at a junction but are different streets",
  ),
  m(
    "unnamed-same-portion",
    "matching.street_or_path",
    mdeg(1010, 402),
    mdeg(1040, 398),
    "yes",
    "both nearest to the footway way-06 between its west end and the intersection at x = 1050",
  ),
  m(
    "unnamed-split-at-intersection",
    "matching.street_or_path",
    mdeg(1020, 402),
    mdeg(1080, 398),
    "no",
    "way-06 is intersected by way-07 at x = 1050: an unnamed street ends there, so these are two streets",
  ),
  m(
    "tie-lower-id",
    "matching.street_or_path",
    mdeg(1185, 270),
    mdeg(1200, 275),
    "yes",
    "H is equidistant from way-08 and way-09 (mirror meridians): lower id way-08, same as A",
    { tags: ["tie"] },
  ),
  m(
    "tie-lower-id-no",
    "matching.street_or_path",
    mdeg(1215, 270),
    mdeg(1200, 275),
    "no",
    "H tie resolves to way-08, A is nearest to way-09",
    { tags: ["tie"] },
  ),
];

// ---- station name length (about the hider's station, not H) ----
// Grapheme counts, spaces and hyphens included (02 §4.2.2):
//   st-a "Central Station" 15   st-b "Zürich HB" 9    st-c "Wipkingen" 9
//   st-d "Stadelhofen" 11       st-e "Bad-Ragaz" 9    st-f "Zu" + U+0308 + "rich Enge" 11
//   st-g 新宿駅 3                st-h "Zug" 3
const HERE = mdeg(0, 300);
function nameLength(
  id: string,
  hiderStation: string,
  seekerStation: string,
  answer: "yes" | "no",
  why: string,
  tags: Tag[] = ["basic"],
  h: ReturnType<typeof hider> | null = hider(HERE),
  note?: string,
): GoldenCase {
  return {
    id: `matching.station_name_length.${id}`,
    spec: "02 §4.2.2 matching station name length; 01 §4.4.1",
    tags,
    input: {
      ...common("metric", h),
      question: "matching.station_name_length",
      hiderStation,
      seekerStation,
    },
    expected: { status: "answer", answer },
    why,
    ...(note ? { note } : {}),
  };
}

matchingCases.push(
  nameLength(
    "equal-lengths",
    "st-b",
    "st-c",
    "yes",
    "'Zürich HB' 9 = 'Wipkingen' 9",
  ),
  nameLength(
    "hyphen-counts",
    "st-e",
    "st-b",
    "yes",
    "'Bad-Ragaz' is 9 with the hyphen, 'Zürich HB' is 9 with the space",
  ),
  nameLength(
    "different-lengths",
    "st-a",
    "st-d",
    "no",
    "'Central Station' 15 vs 'Stadelhofen' 11; the word Station counts when it is in the curated name",
  ),
  nameLength(
    "graphemes-not-code-units",
    "st-f",
    "st-d",
    "yes",
    "'Zürich Enge' (combining diaeresis) is 11 graphemes but 12 UTF-16 units; 'Stadelhofen' is 11",
  ),
  nameLength("cjk", "st-g", "st-h", "yes", "新宿駅 is 3 graphemes, 'Zug' is 3"),
  nameLength(
    "cjk-different",
    "st-g",
    "st-b",
    "no",
    "新宿駅 3 vs 'Zürich HB' 9",
  ),
  nameLength(
    "same-station",
    "st-c",
    "st-c",
    "yes",
    "the same station has the same length",
  ),
  nameLength(
    "hider-fix-not-needed",
    "st-b",
    "st-c",
    "yes",
    "answer depends on the locked station, not the hider fix: no fix is needed",
    ["inferred"],
    null,
    "02 §4.1: Station Name's Length is about the hider's station. The plan does not say a missing fix is fine; inferred.",
  ),
);

// ---- transit line (about the hider's station) ----
// The seekers ride a pattern; yes iff the hider's station is one of the
// pattern's stops (stops flag 1). Pass-through entries do not count (02 §4.2.2).
function line(
  id: string,
  hiderStation: string,
  pattern: number,
  answer: "yes" | "no",
  why: string,
  tags: Tag[] = ["basic"],
  note?: string,
): GoldenCase {
  return {
    id: `matching.transit_line.${id}`,
    spec: "02 §4.2.2 matching transit line; 02 §2.9; 01 §4.4.1",
    tags,
    input: {
      ...common("metric", hider(HERE)),
      question: "matching.transit_line",
      hiderStation,
      pattern,
    },
    expected: { status: "answer", answer },
    why,
    ...(note ? { note } : {}),
  };
}

matchingCases.push(
  line(
    "local-stops",
    "st-b",
    PATTERN.s1LocalEast,
    "yes",
    "S1 local stops at every station incl. Zürich HB",
  ),
  line(
    "express-passes-through",
    "st-b",
    PATTERN.s1ExpressEast,
    "no",
    "S1 express passes Zürich HB without stopping (stops flag 0): no",
    ["basic"],
  ),
  line(
    "express-stops",
    "st-c",
    PATTERN.s1ExpressEast,
    "yes",
    "S1 express stops at Wipkingen",
  ),
  line(
    "reverse-direction",
    "st-a",
    PATTERN.s1LocalWest,
    "yes",
    "the westbound pattern ends at Central Station",
  ),
  line(
    "not-on-line",
    "st-f",
    PATTERN.s1LocalEast,
    "no",
    "Zürich Enge is a T1 station, not on S1",
  ),
  line(
    "other-line",
    "st-m1a",
    PATTERN.m2,
    "no",
    "Rosental is on M1, the seekers ride M2",
  ),
  line(
    "whole-pattern-not-remaining-stops",
    "st-a",
    PATTERN.s1LocalEast,
    "yes",
    "the pattern's first stop counts even if the seekers are already past it: the whole pattern is tested",
    ["open-semantic"],
    "02 open question 11: whole pattern (default) vs only stops still ahead. The default is used.",
  ),
);
