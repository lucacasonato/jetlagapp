// Measuring (02 §4.2.2; 01 §4.4.2): dA and dH are each side's distance to its
// own nearest feature of the layer. "closer" iff dH <= dA (equal is closer,
// 01 Q-RULE-10); otherwise "further". Empty layer: null. Point-to-line and
// point-to-polygon distances are to the geometry, 0 inside a polygon.
//
// Sea level: e(P) is the ground elevation from the DEM (bilinear, rounded to
// 0.1 m); "closer" iff |e(H)| <= |e(A)|. The golden DEM is 2 m per mdeg of x
// (2000 m per degree of longitude), so e = 2 * x and negative west of x = 0.
//
// Layer geometry: coastline = the two shores y = +150 and y = -150 (mdeg), not
// Mirror Lake; admin_border_1 = x = 0; admin_border_2 = x = 0 and y = 0;
// body_of_water = Central Sea (|y| < 150) and Mirror Lake. International
// border and high-speed line are empty. See map.ts.
//
// Distances to E-W lines are meridian arcs: 1 mdeg of latitude = 110.57 m, and
// 100 mdeg = 11057 m. Distances to x = 0 from (x, y) are about |x| * 111.32 m.
import type {
  DistanceCheck,
  GoldenCase,
  MeasuringId,
  PointE7,
  Tag,
} from "../types.ts";
import { common, hider, mdeg, seeker } from "./helpers.ts";
import { kitMeasuringCases } from "./kit.ts";

type Opts = {
  tags?: Tag[];
  accuracyM?: number;
  age?: string;
  note?: string;
  unavailable?: boolean;
  checks?: DistanceCheck[];
};

function m(
  id: string,
  question: MeasuringId,
  a: PointE7,
  h: PointE7,
  answer: "closer" | "further" | "null",
  borderline: boolean | undefined,
  why: string,
  o: Opts = {},
): GoldenCase {
  return {
    id: `${question}.${id}`,
    spec: "02 §4.2.2 measuring; 01 §4.4.2; 01 Q-RULE-10",
    tags: o.tags ?? ["basic"],
    input: {
      ...common("metric", hider(h, o)),
      question,
      anchor: seeker(a),
    },
    expected: o.unavailable ? { status: "location_unavailable" } : {
      status: "answer",
      answer,
      ...(borderline === undefined ? {} : { borderline }),
    },
    why,
    ...(o.note ? { note: o.note } : {}),
    ...(o.checks ? { checks: o.checks } : {}),
  };
}

const d = (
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

export const measuringCases: GoldenCase[] = [
  ...kitMeasuringCases(),

  // ---- empty categories and layers: null ----
  m(
    "empty",
    "measuring.commercial_airport",
    mdeg(0, 300),
    mdeg(-700, 400),
    "null",
    undefined,
    "no commercial airport inside the border: null",
    { tags: ["null"] },
  ),
  m(
    "empty",
    "measuring.aquarium",
    mdeg(0, 300),
    mdeg(-700, 400),
    "null",
    undefined,
    "no aquarium: null",
    { tags: ["null"] },
  ),
  m(
    "empty",
    "measuring.high_speed_line",
    mdeg(0, 300),
    mdeg(-700, 400),
    "null",
    undefined,
    "no high-speed line in the border: null",
    { tags: ["null"] },
  ),
  m(
    "empty",
    "measuring.international_border",
    mdeg(0, 300),
    mdeg(-700, 400),
    "null",
    undefined,
    "no international border in the border: null",
    { tags: ["null"] },
  ),

  // ---- coastline: shores at y = 150 and y = -150 ----
  // A = (100, 250): 100 mdeg north of the north shore = 11057 m.
  m(
    "closer",
    "measuring.coastline",
    mdeg(100, 250),
    mdeg(-500, 200),
    "closer",
    false,
    "A 11057 m from the north shore, H 5529 m",
    {
      checks: [
        d(mdeg(100, 250), mdeg(100, 150), 11057.4),
        d(mdeg(-500, 200), mdeg(-500, 150), 5528.7),
      ],
    },
  ),
  m(
    "further",
    "measuring.coastline",
    mdeg(100, 250),
    mdeg(-500, 450),
    "further",
    false,
    "A 11057 m from the shore, H 33.2 km",
    { checks: [d(mdeg(-500, 450), mdeg(-500, 150), 33_172.0, 3)] },
  ),
  m(
    "tie-mirror",
    "measuring.coastline",
    mdeg(100, 250),
    mdeg(-700, -250),
    "closer",
    true,
    "H is A mirrored across the equator: its nearest shore is the south shore at the same 11057 m; equal is closer",
    { tags: ["tie", "borderline"] },
  ),
  m(
    "on-the-shore",
    "measuring.coastline",
    mdeg(100, 250),
    mdeg(300, 150),
    "closer",
    false,
    "H is on the north shore: distance 0",
    { tags: ["boundary"] },
  ),
  m(
    "lake-is-not-coastline",
    "measuring.coastline",
    mdeg(0, 260),
    mdeg(-820, 310),
    "further",
    false,
    "H is in Mirror Lake but 17.7 km from the sea; the lake is not coastline. A is 12.2 km from the shore",
    {
      checks: [
        d(mdeg(0, 260), mdeg(0, 150), 12_163.0, 2),
        d(mdeg(-820, 310), mdeg(-820, 150), 17_692.0, 3),
      ],
    },
  ),

  // ---- body of water: Central Sea (|y| < 150) and Mirror Lake ----
  m(
    "closer-to-lake",
    "measuring.body_of_water",
    mdeg(0, 300),
    mdeg(-780, 330),
    "closer",
    false,
    "A is 16.6 km from the sea; H is 20 mdeg (2.2 km) from the lake edge at x = -800",
    {
      checks: [
        d(mdeg(0, 300), mdeg(0, 150), 16_586.0, 2),
        d(mdeg(-780, 330), mdeg(-800, 330), 2226.0, 2),
      ],
    },
  ),
  m(
    "inside-water",
    "measuring.body_of_water",
    mdeg(0, 300),
    mdeg(-820, 310),
    "closer",
    false,
    "H is inside Mirror Lake: distance 0",
  ),
  m(
    "both-inside-tie",
    "measuring.body_of_water",
    mdeg(-810, 340),
    mdeg(-850, 310),
    "closer",
    true,
    "A and H are both inside Mirror Lake: 0 = 0, equal is closer",
    { tags: ["tie", "borderline"] },
  ),
  m(
    "in-sea",
    "measuring.body_of_water",
    mdeg(0, 300),
    mdeg(500, 0),
    "closer",
    false,
    "H is in the sea: distance 0",
  ),
  m(
    "further",
    "measuring.body_of_water",
    mdeg(0, 300),
    mdeg(500, 500),
    "further",
    false,
    "A is 16.6 km from the sea; H is 350 mdeg (38.7 km)",
    { checks: [d(mdeg(500, 500), mdeg(500, 150), 38_700.0, 5)] },
  ),

  // ---- admin borders ----
  // A = (-100, 300): 11132 m from x = 0 and 33.2 km from y = 0.
  m(
    "closer",
    "measuring.admin_1_border",
    mdeg(-100, 300),
    mdeg(-30, 500),
    "closer",
    false,
    "A 11132 m from x = 0; H 3340 m",
    {
      checks: [
        d(mdeg(-100, 300), mdeg(0, 300), 11_131.9, 2),
        d(mdeg(-30, 500), mdeg(0, 500), 3339.6, 1),
      ],
    },
  ),
  m(
    "further",
    "measuring.admin_1_border",
    mdeg(-100, 300),
    mdeg(-300, 100),
    "further",
    false,
    "H is 33.4 km from x = 0 (only the L1 border counts here)",
  ),
  m(
    "tie-mirror",
    "measuring.admin_1_border",
    mdeg(-100, 300),
    mdeg(100, 300),
    "closer",
    true,
    "H mirrors A across x = 0: equal distances; equal is closer",
    { tags: ["tie", "borderline"] },
  ),
  m(
    "closer",
    "measuring.admin_2_border",
    mdeg(-100, 300),
    mdeg(-300, 100),
    "closer",
    false,
    "A 11132 m from x = 0; H is 100 mdeg (11057 m) from y = 0: the nearest of the two L2 border lines counts",
    { checks: [d(mdeg(-300, 100), mdeg(-300, 0), 11_057.4, 1)] },
  ),
  m(
    "further",
    "measuring.admin_2_border",
    mdeg(-100, 300),
    mdeg(-500, 400),
    "further",
    false,
    "H is 44.2 km from y = 0 and 55.7 km from x = 0",
  ),
  m(
    "tie-mirror-x",
    "measuring.admin_2_border",
    mdeg(-100, 300),
    mdeg(100, 300),
    "closer",
    true,
    "mirror across x = 0",
    { tags: ["tie", "borderline"] },
  ),
  m(
    "tie-mirror-equator",
    "measuring.admin_2_border",
    mdeg(-100, 300),
    mdeg(-100, -300),
    "closer",
    true,
    "mirror across y = 0 (the equator)",
    { tags: ["tie", "borderline"] },
  ),

  // ---- sea level: e = 2 m per mdeg of x ----
  // A = (5, 300): e = 10.0 m.
  m(
    "closer",
    "measuring.sea_level",
    mdeg(5, 300),
    mdeg(3, 300),
    "closer",
    undefined,
    "e(H) = 6.0 m, e(A) = 10.0 m",
    {
      note:
        "elevation margins are not in metres of position, so borderline is not specified",
    },
  ),
  m(
    "further",
    "measuring.sea_level",
    mdeg(5, 300),
    mdeg(8, 300),
    "further",
    undefined,
    "e(H) = 16.0 m > 10.0 m",
  ),
  m(
    "tie-abs-equal",
    "measuring.sea_level",
    mdeg(5, 300),
    mdeg(-5, 300),
    "closer",
    undefined,
    "e(H) = -10.0 m, |-10.0| = |10.0|: equal is closer",
    { tags: ["tie"] },
  ),
  m(
    "below-sea-level-further",
    "measuring.sea_level",
    mdeg(5, 300),
    mdeg(-7, 300),
    "further",
    undefined,
    "e(H) = -14.0 m: abs is used, 14.0 > 10.0",
  ),
  m(
    "below-sea-level-closer",
    "measuring.sea_level",
    mdeg(5, 300),
    mdeg(-3, 300),
    "closer",
    undefined,
    "e(H) = -6.0 m: |-6.0| < 10.0",
  ),
  m(
    "tie-after-rounding",
    "measuring.sea_level",
    mdeg(5, 300),
    mdeg(5.012, 300),
    "closer",
    undefined,
    "e(H) = 10.024 m rounds to 10.0 m, equal to e(A) after rounding to 0.1 m: closer",
    { tags: ["tie", "boundary"] },
  ),
  m(
    "just-further-after-rounding",
    "measuring.sea_level",
    mdeg(5, 300),
    mdeg(5.04, 300),
    "further",
    undefined,
    "e(H) = 10.08 m rounds to 10.1 m > 10.0 m",
    { tags: ["boundary"] },
  ),
  m(
    "usable-fix-at-limits",
    "measuring.sea_level",
    mdeg(5, 300),
    mdeg(8, 300),
    "further",
    undefined,
    "fix age exactly 60 s and accuracy exactly 50 m are usable (inclusive)",
    { tags: ["fix"], age: "PT60S", accuracyM: 50 },
  ),

  // ---- fixes ----
  {
    id: "measuring.coastline.fix-none",
    spec: "02 §4.2.1 fix acceptance",
    tags: ["fix"],
    input: {
      ...common("metric", null),
      question: "measuring.coastline",
      anchor: seeker(mdeg(100, 250)),
    },
    expected: { status: "location_unavailable" },
    why: "no hider fix at all: the hider asserts",
  },
  m(
    "fix-stale",
    "measuring.museum",
    mdeg(-212, 512),
    mdeg(-210, 501),
    "closer",
    undefined,
    "fix age 2 min > FIX_MAX_AGE 60 s: no usable fix, the hider asserts",
    { tags: ["fix"], age: "PT2M", unavailable: true },
  ),
];
