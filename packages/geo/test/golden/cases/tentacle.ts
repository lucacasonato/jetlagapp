// Tentacle (02 §4.2.2; 01 §4.4.6): with radius R from the room's value set,
//   dist(A, H) > R                -> not_within_reach
//   else T = { f : dist(A, f) <= R };  T empty -> null
//   else the feature of T nearest to H, ties to the lowest id -> { place: id }
// The reach check comes first: an empty category with H outside R is
// not_within_reach, not null.
//
// R: museums, libraries, movie theaters, hospitals 2 km / 1 mi = 1609.344 m;
// zoos, aquariums, amusement parks, metro lines 25 km / 15 mi = 24140.16 m.
//
// Near kits (museum, library, movie theater, hospital), centre C = (cx, cy):
//   f1 (cx-10, cy)  1113 m west of A = C
//   f2 (cx+10, cy)  1113 m east
//   f3 (cx, cy-25)  2764 m south: outside both radii
//   f4 (cx, cy+17.5) 1935 m north: inside 2 km, outside 1 mi
// Far kits (zoo, amusement park), centre C: f1..f3 as above, plus
//   f4 (cx+220, cy)  24.49 km east: inside 25 km, outside 15 mi = 24.14 km
//   f5 (cx-300, cy)  33.4 km west: outside both
// Metro lines (A = (0, 300)): m1 at x = -100 (11.1 km), m2 at x = 150
// (16.7 km), m3 at x = 260 (28.9 km: outside both radii). Feature id = line id.
import type {
  DistanceCheck,
  GoldenCase,
  PointE7,
  Tag,
  TentacleId,
} from "../types.ts";
import { KIT_CENTERS, KIT_PREFIX, type KitCategory } from "../map.ts";
import { common, hider, mdeg, seeker } from "./helpers.ts";

type Expected = "not_within_reach" | "null" | "unavailable" | { place: string };

function t(
  id: string,
  question: TentacleId,
  units: "metric" | "imperial",
  a: PointE7,
  h: PointE7,
  expected: Expected,
  why: string,
  tags: Tag[] = ["basic"],
  checks: DistanceCheck[] = [],
  note?: string,
  fix?: { age?: string; accuracyM?: number } | null,
): GoldenCase {
  const unavailable = fix === null;
  return {
    id: `${question}.${id}.${units}`,
    spec: "02 §4.2.2 tentacle; 01 §4.4.6",
    tags,
    input: {
      ...common(units, unavailable ? null : hider(h, fix ?? {})),
      question,
      anchor: seeker(a),
    },
    expected: expected === "unavailable"
      ? { status: "location_unavailable" }
      : { status: "answer", answer: expected },
    why,
    ...(checks.length > 0 ? { checks } : {}),
    ...(note ? { note } : {}),
  };
}

const kp = (cat: KitCategory, dx: number, dy: number): PointE7 => {
  const [cx, cy] = KIT_CENTERS[cat];
  return mdeg(cx + dx, cy + dy);
};
const c = (
  from: PointE7,
  to: PointE7,
  meters: number,
  tolM = 1,
): DistanceCheck => ({
  from,
  to,
  meters,
  tolM,
});

const OPEN_Q3 =
  "02 open question 3: the answer is the nearest feature within the circle even if the hider's overall nearest is outside it (diagram: Voronoi clipped to the circle). Default used.";

export const tentacleCases: GoldenCase[] = [];

// ---- museums (near kit, C = (-200, 510)) ----
{
  const cat: KitCategory = "museum";
  const A = kp(cat, 0, 0);
  const p = KIT_PREFIX[cat];
  const q: TentacleId = "tentacle.museums";
  tentacleCases.push(
    t(
      "nearest-in-reach",
      q,
      "metric",
      A,
      kp(cat, -6, 2),
      { place: `${p}-1` },
      "H is 703.7 m from A (within 2 km); nearest of T = {mus-1, mus-2, mus-4} is mus-1 (497 m)",
      ["basic"],
      [c(A, kp(cat, -6, 2), 703.7)],
    ),
    t(
      "nearest-in-reach",
      q,
      "imperial",
      A,
      kp(cat, -6, 2),
      { place: `${p}-1` },
      "H is 703.7 m from A (within 1 mi); nearest of T = {mus-1, mus-2} is mus-1",
    ),
    t(
      "tie-lower-id",
      q,
      "metric",
      A,
      kp(cat, 0, 3),
      { place: `${p}-1` },
      "H is 1161 m from both mus-1 and mus-2 (mirror), mus-4 is 1603 m: lower id mus-1 wins",
      ["tie"],
      [c(A, kp(cat, 0, 3), 331.7)],
    ),
    t(
      "not-within-reach",
      q,
      "metric",
      A,
      kp(cat, 30, 0),
      "not_within_reach",
      "H is 3340 m from A > 2 km",
      ["basic"],
      [c(A, kp(cat, 30, 0), 3339.6)],
    ),
    t(
      "not-within-reach",
      q,
      "imperial",
      A,
      kp(cat, 30, 0),
      "not_within_reach",
      "H is 3340 m from A > 1 mi",
    ),
    t(
      "overall-nearest-outside-circle",
      q,
      "metric",
      A,
      kp(cat, -2, -17),
      { place: `${p}-1` },
      "H is 1893 m from A (within 2 km). Its overall nearest, mus-3 (912 m), is 2764 m from A so not in T; of T the nearest is mus-1 (2080 m)",
      ["open-semantic"],
      [c(A, kp(cat, -2, -17), 1892.8)],
      OPEN_Q3,
    ),
    t(
      "paired-reach",
      q,
      "imperial",
      A,
      kp(cat, -2, -17),
      "not_within_reach",
      "the same H is 1893 m from A > 1 mi = 1609.344 m (the metric set says within reach)",
      ["paired-units"],
    ),
    t(
      "paired-members",
      q,
      "metric",
      A,
      kp(cat, 0, 13.6),
      { place: `${p}-4` },
      "H is 1504 m from A; mus-4 (1935 m from A) is in T for 2 km and is 431 m from H",
      ["paired-units"],
      [c(A, kp(cat, 0, 13.6), 1503.8)],
    ),
    t(
      "paired-members",
      q,
      "imperial",
      A,
      kp(cat, 0, 13.6),
      { place: `${p}-1` },
      "same H; mus-4 is 1935 m from A > 1 mi so not in T = {mus-1, mus-2}; they tie at 1871 m: mus-1",
      ["paired-units", "tie"],
    ),
    // Exactly on R. A = [-2000000, 5100000]; H is k units of latitude north.
    // k = 180874 -> 200000.28 cm -> 200000 cm = exactly 2 km. H is 6.5 m from mus-4.
    t(
      "on-boundary-within",
      q,
      "metric",
      A,
      [-2_000_000, 5_100_000 + 180_874],
      { place: `${p}-4` },
      "dist(A, H) = 200000 cm = R exactly: within reach (<=). Nearest of T is mus-4",
      ["boundary"],
      [c(A, [-2_000_000, 5_100_000 + 180_874], 2000.0, 0.02)],
    ),
    t(
      "1cm-inside",
      q,
      "metric",
      A,
      [-2_000_000, 5_100_000 + 180_873],
      { place: `${p}-4` },
      "199999 cm <= R",
      ["boundary"],
    ),
    t(
      "beyond-boundary",
      q,
      "metric",
      A,
      [-2_000_000, 5_100_000 + 180_878],
      "not_within_reach",
      "200005 cm > 200000 cm",
      ["boundary"],
    ),
    t(
      "empty-set",
      q,
      "metric",
      mdeg(1500, 500),
      mdeg(1505, 505),
      "null",
      "no museum within 2 km of A, and H is within 2 km (785 m) of A: null",
      ["null"],
    ),
    t(
      "fix-stale",
      q,
      "metric",
      A,
      kp(cat, -6, 2),
      "unavailable",
      "fix age 61 s > FIX_MAX_AGE 60 s: no usable fix, the hider asserts",
      ["fix"],
      [],
      undefined,
      { age: "PT61S" },
    ),
  );
}
// ---- libraries, movie theaters, hospitals: same near kit, two cases each ----
for (
  const [id, cat] of [
    ["tentacle.libraries", "library"],
    ["tentacle.movie_theaters", "movie_theater"],
    ["tentacle.hospitals", "hospital"],
  ] as [TentacleId, KitCategory][]
) {
  const A = kp(cat, 0, 0);
  const p = KIT_PREFIX[cat];
  tentacleCases.push(
    t(
      "nearest-in-reach",
      id,
      "metric",
      A,
      kp(cat, -6, 2),
      { place: `${p}-1` },
      `H is 703.7 m from A; nearest of T is ${p}-1`,
    ),
    t(
      "not-within-reach",
      id,
      "imperial",
      A,
      kp(cat, 30, 0),
      "not_within_reach",
      "H is 3340 m from A > 1 mi",
    ),
    t(
      "paired-members",
      id,
      "imperial",
      A,
      kp(cat, 0, 13.6),
      { place: `${p}-1` },
      `${p}-4 is 1935 m from A: in T for 2 km, not for 1 mi; H 1504 m from A; ${p}-1 and ${p}-2 tie, lower id`,
      ["paired-units", "tie"],
    ),
  );
}

// ---- zoos (far kit, C = (600, 250)) ----
{
  const cat: KitCategory = "zoo";
  const A = kp(cat, 0, 0);
  const p = KIT_PREFIX[cat];
  const q: TentacleId = "tentacle.zoos";
  tentacleCases.push(
    t(
      "nearest-in-reach",
      q,
      "metric",
      A,
      kp(cat, 100, 0),
      { place: `${p}-2` },
      "H is 11.1 km from A; zoo-2 is 10.0 km from H, zoo-4 is 13.4 km",
      ["basic"],
      [c(A, kp(cat, 100, 0), 11_131.9, 2)],
    ),
    t(
      "paired-members",
      q,
      "metric",
      A,
      kp(cat, 210, 0),
      { place: `${p}-4` },
      "H is 23.4 km from A; zoo-4 (24.49 km from A) is in T for 25 km and 1.1 km from H",
      ["paired-units"],
      [c(A, kp(cat, 210, 0), 23_377.0, 5)],
    ),
    t(
      "paired-members",
      q,
      "imperial",
      A,
      kp(cat, 210, 0),
      { place: `${p}-2` },
      "same H; zoo-4 is 24.49 km from A > 15 mi = 24.14 km so not in T; nearest of T is zoo-2",
      ["paired-units"],
    ),
    t(
      "paired-reach",
      q,
      "metric",
      A,
      kp(cat, 222, 0),
      { place: `${p}-4` },
      "H is 24.71 km from A <= 25 km; nearest of T is zoo-4",
      ["paired-units"],
      [c(A, kp(cat, 222, 0), 24_712.0, 5)],
    ),
    t(
      "paired-reach",
      q,
      "imperial",
      A,
      kp(cat, 222, 0),
      "not_within_reach",
      "H is 24.71 km from A > 15 mi = 24.14 km",
      ["paired-units"],
    ),
    t(
      "not-within-reach",
      q,
      "metric",
      A,
      kp(cat, 230, 0),
      "not_within_reach",
      "H is 25.6 km from A > 25 km",
      ["basic"],
      [c(A, kp(cat, 230, 0), 25_603.0, 5)],
    ),
    t(
      "overall-nearest-outside-circle",
      q,
      "metric",
      A,
      kp(cat, -200, 0),
      { place: `${p}-1` },
      "H is 22.3 km from A. zoo-5 (33.4 km from A, not in T) is 11.1 km from H, the overall nearest; of T the nearest is zoo-1 (21.1 km)",
      ["open-semantic"],
      [],
      OPEN_Q3,
    ),
    // Along the parallel y = 250 the distance A to H is 25 km at about k = 2245810,
    // but that value sits 0.1 cm from a rounding step, so these two use 10 cm margins.
    t(
      "just-inside-25km",
      q,
      "metric",
      [6_000_000, 2_500_000],
      [6_000_000 + 2_245_800, 2_500_000],
      { place: `${p}-4` },
      "~24999.89 m <= 25 km; nearest of T is zoo-4 (4.6 mdeg)",
      ["boundary"],
    ),
    t(
      "just-outside-25km",
      q,
      "metric",
      [6_000_000, 2_500_000],
      [6_000_000 + 2_245_820, 2_500_000],
      "not_within_reach",
      "~25000.12 m > 25 km",
      ["boundary"],
    ),
    // R = 15 mi = 24140.16 m = 2414016 cm exactly. k = 2168568 -> 2414016.03 cm.
    t(
      "on-boundary-imperial",
      q,
      "imperial",
      [6_000_000, 2_500_000],
      [6_000_000 + 2_168_568, 2_500_000],
      { place: `${p}-2` },
      "2414016 cm = 15 mi exactly: within reach; zoo-4 is excluded (24.49 km), nearest of T is zoo-2",
      ["boundary", "paired-units"],
      [c(
        [6_000_000, 2_500_000],
        [6_000_000 + 2_168_568, 2_500_000],
        24_140.16,
        0.02,
      )],
    ),
    t(
      "1cm-beyond-imperial",
      q,
      "imperial",
      [6_000_000, 2_500_000],
      [6_000_000 + 2_168_569, 2_500_000],
      "not_within_reach",
      "2414017 cm > 2414016 cm",
      ["boundary", "paired-units"],
    ),
    t(
      "same-point-metric",
      q,
      "metric",
      [6_000_000, 2_500_000],
      [6_000_000 + 2_168_568, 2_500_000],
      { place: `${p}-4` },
      "same H as the imperial boundary case, 24.14 km <= 25 km: zoo-4 is in T and 3.1 mdeg from H",
      ["paired-units"],
    ),
  );
}

// ---- amusement parks ----
{
  const cat: KitCategory = "amusement_park";
  const A = kp(cat, 0, 0);
  const p = KIT_PREFIX[cat];
  tentacleCases.push(
    t(
      "paired-members",
      "tentacle.amusement_parks",
      "metric",
      A,
      kp(cat, 210, 0),
      { place: `${p}-4` },
      "H is 23.4 km from A; ap-4 (24.49 km from A) is in T for 25 km",
    ),
    t(
      "paired-members",
      "tentacle.amusement_parks",
      "imperial",
      A,
      kp(cat, 210, 0),
      { place: `${p}-2` },
      "ap-4 is not in T for 15 mi; nearest of T is ap-2",
      ["paired-units"],
    ),
  );
}

// ---- aquariums: empty category ----
tentacleCases.push(
  t(
    "empty-within-reach",
    "tentacle.aquariums",
    "metric",
    mdeg(0, 300),
    mdeg(10, 305),
    "null",
    "no aquarium on the map, H is 1.2 km from A (within 25 km): null",
    ["null"],
  ),
  t(
    "empty-outside-reach",
    "tentacle.aquariums",
    "metric",
    mdeg(0, 300),
    mdeg(300, 300),
    "not_within_reach",
    "the reach check comes first: H is 33 km from A > 25 km, so not within reach even though T is empty",
    ["null", "inferred"],
    [],
    "02 §4.2.2 lists the reach check before the empty-set check; the plan does not show this combination.",
  ),
);

// ---- metro lines (A = (0, 300)) ----
{
  const A = mdeg(0, 300);
  const q: TentacleId = "tentacle.metro_lines";
  tentacleCases.push(
    t(
      "nearest-in-reach",
      q,
      "metric",
      A,
      mdeg(140, 300),
      { place: "m2" },
      "H is 15.6 km from A; m2 is 10 mdeg (1.1 km) from H, m1 is 240 mdeg",
      ["basic"],
      [c(A, mdeg(140, 300), 15_584.7, 2)],
    ),
    t(
      "nearest-m1",
      q,
      "metric",
      A,
      mdeg(-60, 300),
      { place: "m1" },
      "m1 (x = -100) is 40 mdeg from H, m2 is 210 mdeg",
    ),
    t(
      "tie-lower-id",
      q,
      "metric",
      A,
      mdeg(25, 300),
      { place: "m1" },
      "H at x = 25 is 125 mdeg from both m1 (x = -100) and m2 (x = 150): lower id m1",
      ["tie"],
    ),
    t(
      "overall-nearest-outside-circle",
      q,
      "metric",
      A,
      mdeg(220, 300),
      { place: "m2" },
      "H is 24.49 km from A (<= 25 km). m3 (x = 260) is nearest to H (40 mdeg) but 28.9 km from A so not in T; of T the nearest is m2 (70 mdeg)",
      ["open-semantic", "paired-units"],
      [c(A, mdeg(220, 300), 24_490.0, 3)],
      OPEN_Q3,
    ),
    t(
      "paired-reach",
      q,
      "imperial",
      A,
      mdeg(220, 300),
      "not_within_reach",
      "H is 24.49 km from A > 15 mi = 24.14 km",
      ["paired-units"],
    ),
    t(
      "not-within-reach",
      q,
      "metric",
      A,
      mdeg(300, 300),
      "not_within_reach",
      "H is 33.4 km from A > 25 km",
    ),
    t(
      "empty-set",
      q,
      "metric",
      mdeg(1500, 300),
      mdeg(1505, 305),
      "null",
      "no metro line within 25 km of A (m3 is 138 km away); H is within reach: null",
      ["null"],
    ),
    t(
      "fix-none",
      q,
      "metric",
      A,
      mdeg(140, 300),
      "unavailable",
      "no hider fix: the hider asserts",
      ["fix"],
      [],
      undefined,
      null,
    ),
  );
}
