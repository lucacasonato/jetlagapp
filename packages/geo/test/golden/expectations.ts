// The golden expectations: every case with inputs, expected answer and a
// one-line reason. Cases are grouped by question family in `cases/`; each file
// starts with the rule it encodes and the arithmetic behind its numbers.
//
// Defaults used where 02 §4.2 leaves a point open (see the report for GEO-02):
//  - Ties (equal distances after rounding to whole centimetres): lowest stable
//    feature id wins (02 §4.2.1). Measuring ties and equal elevations answer
//    "closer" (01 Q-RULE-10). Thermometer equal distances answer "colder".
//  - A point within 0.5 m of a shared division or landmass boundary belongs to
//    the polygon with the lower id (02 §4.2.1).
//  - Tentacle: the reach check (dist(A, H) > R) comes before the empty-set
//    check; the answer is the nearest feature within the circle (02 open
//    question 3). Transit line: whole pattern (02 open question 11).
//  - A fix is usable iff age <= PT60S and accuracy <= 50 m, both inclusive.
//    Station-based questions (name length, transit line) need no hider fix.
import type { GoldenCase } from "./types.ts";
import { matchingCases } from "./cases/matching.ts";
import { measuringCases } from "./cases/measuring.ts";
import { radarCases } from "./cases/radar.ts";
import { tentacleCases } from "./cases/tentacle.ts";
import { thermometerCases } from "./cases/thermometer.ts";

export const GOLDEN_CASES: readonly GoldenCase[] = [
  ...radarCases,
  ...thermometerCases,
  ...matchingCases,
  ...measuringCases,
  ...tentacleCases,
];
