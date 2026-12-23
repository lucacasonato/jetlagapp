// Thermometer (02 §4.2.2; 01 §4.4.4): dS = dist(S, H), dE = dist(E, H) with H
// at answer time. "hotter" iff dE < dS, otherwise "colder"; equal is colder
// (rules: "Otherwise, you are colder").
//
// The answer does not depend on the chosen distance. The app enforces
// dist(S, E) >= that distance before sending (01 §4.4.4), so every case keeps
// S and E at least that far apart (1 km / 1/2 mi = 804.672 m, 5 km / 3 mi,
// 15 km / 10 mi = 16.09 km, 75 km / 50 mi = 80.47 km).
//
// Ties are exact. S and E are mirror images across a meridian, so every H on
// that meridian is equally far from both, on or off the equator.
import type {
  DistanceCheck,
  GoldenCase,
  PointE7,
  ThermometerId,
} from "../types.ts";
import { common, eq, hider, mdeg, seeker } from "./helpers.ts";

function thermo(
  id: string,
  question: ThermometerId,
  units: "metric" | "imperial",
  s: PointE7,
  e: PointE7,
  h: PointE7,
  answer: "hotter" | "colder",
  why: string,
  checks: DistanceCheck[],
  tags: GoldenCase["tags"] = ["basic"],
  hiderOpts: { accuracyM?: number; age?: string } = {},
): GoldenCase {
  return {
    id: `thermometer.${id}`,
    spec: "02 §4.2.2 thermometer; 01 §4.4.4",
    tags,
    input: {
      ...common(units, hider(h, hiderOpts)),
      question,
      start: seeker(s),
      end: seeker(e),
    },
    expected: { status: "answer", answer },
    why,
    checks,
  };
}

const S0: PointE7 = [0, 0];

export const thermometerCases: GoldenCase[] = [
  // t1: S = origin, E = 1200 m east (k = 107798 -> 1200.00 m >= 1 km).
  thermo(
    "t1.hotter",
    "thermometer.t1",
    "metric",
    S0,
    eq(107798),
    eq(179663),
    "hotter",
    "H 2000 m east of S: dS = 2000 m, dE = 800 m; dE < dS",
    [{ from: S0, to: eq(179663), meters: 2000 }, {
      from: eq(107798),
      to: eq(179663),
      meters: 800,
    }],
  ),
  thermo(
    "t1.colder",
    "thermometer.t1",
    "metric",
    S0,
    eq(107798),
    eq(-44916),
    "colder",
    "H 500 m west of S: dS = 500 m, dE = 1700 m; dE > dS",
    [{ from: S0, to: eq(-44916), meters: 500 }, {
      from: eq(107798),
      to: eq(-44916),
      meters: 1700,
    }],
  ),
  // S = 0, E = 100000 (1113.19 m), H = 50000 (556.6 m from both).
  thermo(
    "t1.tie-on-axis",
    "thermometer.t1",
    "metric",
    S0,
    eq(100000),
    eq(50000),
    "colder",
    "H midway: dS = dE = 556.60 m exactly; equal is colder",
    [
      { from: S0, to: eq(50000), meters: 556.6 },
      { from: eq(100000), to: eq(50000), meters: 556.6 },
    ],
    ["tie"],
  ),
  thermo(
    "t1.tie-off-axis",
    "thermometer.t1",
    "metric",
    S0,
    eq(100000),
    [50000, 30000],
    "colder",
    "H 332 m north of the bisector meridian: dS = dE (mirror images); equal is colder",
    [
      { from: S0, to: [50000, 30000], meters: 648.0, tolM: 1 },
      { from: eq(100000), to: [50000, 30000], meters: 648.0, tolM: 1 },
    ],
    ["tie"],
  ),
  thermo(
    "t1.imperial.hotter",
    "thermometer.t1",
    "imperial",
    S0,
    eq(75000),
    eq(100000),
    "hotter",
    "S-E is 834.9 m >= 1/2 mi = 804.672 m; dS = 1113.2 m, dE = 278.3 m",
    [
      { from: S0, to: eq(100000), meters: 1113.19 },
      { from: eq(75000), to: eq(100000), meters: 278.3 },
    ],
    ["paired-units"],
  ),
  // t2: 5 km / 3 mi: E = 500000 (5565.97 m >= 5 km and >= 4828 m).
  thermo(
    "t2.hotter",
    "thermometer.t2",
    "metric",
    S0,
    eq(500000),
    [550000, 20000],
    "hotter",
    "H just past E: dE = 599 m, dS = 6130 m",
    [
      { from: eq(500000), to: [550000, 20000], meters: 598.9, tolM: 1 },
      { from: S0, to: [550000, 20000], meters: 6130.0, tolM: 5 },
    ],
  ),
  thermo(
    "t2.imperial.colder",
    "thermometer.t2",
    "imperial",
    S0,
    eq(500000),
    eq(-200000),
    "colder",
    "H 2226 m west of S: dS = 2226 m, dE = 7792 m",
    [
      { from: S0, to: eq(-200000), meters: 2226.39 },
      { from: eq(500000), to: eq(-200000), meters: 7792.36 },
    ],
    ["paired-units"],
  ),
  // t3: 15 km / 10 mi: E = 150 mdeg east (16.70 km >= 16.09 km).
  thermo(
    "t3.hotter",
    "thermometer.t3",
    "metric",
    S0,
    mdeg(150, 0),
    mdeg(100, 40),
    "hotter",
    "dS = sqrt(11132^2 + 4423^2) = 11978 m, dE = sqrt(5566^2 + 4423^2) = 7110 m",
    [
      { from: S0, to: mdeg(100, 40), meters: 11978.0, tolM: 5 },
      { from: mdeg(150, 0), to: mdeg(100, 40), meters: 7110.0, tolM: 5 },
    ],
  ),
  thermo(
    "t3.imperial.colder",
    "thermometer.t3",
    "imperial",
    S0,
    mdeg(150, 0),
    mdeg(-30, 20),
    "colder",
    "H west and north of S: dS = 4005 m, dE = 20.1 km",
    [
      { from: S0, to: mdeg(-30, 20), meters: 4005.4, tolM: 1 },
      { from: mdeg(150, 0), to: mdeg(-30, 20), meters: 20_150.0, tolM: 20 },
    ],
    ["paired-units"],
  ),
  // t4: 75 km / 50 mi: S = (-500, 300), E = (300, 300) mdeg, 89 km apart (>= 80.47 km).
  thermo(
    "t4.colder",
    "thermometer.t4",
    "metric",
    mdeg(-500, 300),
    mdeg(300, 300),
    mdeg(-550, 320),
    "colder",
    "H west of S: dS ~ 5.99 km, dE ~ 94.9 km",
    [
      { from: mdeg(-500, 300), to: mdeg(-550, 320), meters: 5989.0, tolM: 5 },
      { from: mdeg(300, 300), to: mdeg(-550, 320), meters: 94_660.0, tolM: 50 },
    ],
  ),
  thermo(
    "t4.imperial.hotter",
    "thermometer.t4",
    "imperial",
    mdeg(-500, 300),
    mdeg(300, 300),
    mdeg(200, 310),
    "hotter",
    "H near E: dE ~ 11.1 km, dS ~ 77.9 km",
    [
      { from: mdeg(300, 300), to: mdeg(200, 310), meters: 11_200.0, tolM: 50 },
      { from: mdeg(-500, 300), to: mdeg(200, 310), meters: 77_900.0, tolM: 50 },
    ],
    ["paired-units"],
  ),
  // S = 0, E = 8000000 (89.06 km), H on meridian 4000000 and 500 m north.
  thermo(
    "t4.tie",
    "thermometer.t4",
    "metric",
    S0,
    eq(8000000),
    [4000000, 50000],
    "colder",
    "H on the bisector meridian: dS = dE exactly; equal is colder",
    [
      { from: S0, to: [4000000, 50000], meters: 44_534.0, tolM: 5 },
      { from: eq(8000000), to: [4000000, 50000], meters: 44_534.0, tolM: 5 },
    ],
    ["tie"],
  ),
];

// Fix usability applies to H as for every computed question.
thermometerCases.push({
  id: "thermometer.t1.fix-stale",
  spec: "02 §4.2.1 fix acceptance",
  tags: ["fix"],
  input: {
    ...common("metric", hider(eq(179663), { age: "PT61S" })),
    question: "thermometer.t1",
    start: seeker(S0),
    end: seeker(eq(107798)),
  },
  expected: { status: "location_unavailable" },
  why:
    "would be hotter, but the fix is 61 s old > FIX_MAX_AGE: the hider asserts",
});
