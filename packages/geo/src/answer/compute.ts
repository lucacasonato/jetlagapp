// Authoritative answer computation (02 §4.2.2), GEO-03 part: radar,
// thermometer, measuring and admin-division matching.
//
// Pure and deterministic: no clock, randomness or locale. Distances are
// geodesic (GeographicLib), quantized to 1e-7 degrees, rounded to whole
// centimetres before any comparison.

import { getQuestion, lengthIn, type PairedLength } from "@jetlag/rules";
import { fixUsability } from "../fix.ts";
import {
  GEODESIC_MASK,
  geodesicDistanceCm,
  type LonLat,
  quantize,
  WGS84,
} from "../geodesic.ts";
import { lengthToCmExact } from "../units.ts";
import type { PointCategoryKey } from "../format/index.ts";
import { prepareAnswerMap, type PreparedMap } from "./prepared.ts";
import {
  ADMIN_MATCHING_IDS,
  type AnswerExplanation,
  type AnswerInput,
  type AnswerMap,
  type AnswerResult,
  type AnswerValue,
  MEASURING_AREA_LAYER,
  MEASURING_LINE_LAYER,
  MEASURING_POINT_CATEGORY,
  type NearestFact,
  RADAR_FIXED_IDS,
  type SeekerPoint,
  THERMOMETER_IDS,
} from "./types.ts";

type Basis = { fixAt: Temporal.Instant; accuracyM: number };

type Computed = {
  answer: AnswerValue;
  borderline: boolean;
  marginCm: number | null;
  explanation: AnswerExplanation;
};

const point = (p: { lon: number; lat: number }): LonLat => quantize(p);

/**
 * Compute the answer to one question for one map version.
 *
 * Returns `location_unavailable` when the hider has no usable fix (02
 * §4.2.1); the caller then follows the hider-asserted path (02 §4.2.3).
 * Throws `RangeError` for invalid coordinates or an unsupported question.
 */
export function computeAnswer(
  map: AnswerMap,
  input: AnswerInput,
): AnswerResult {
  const hiderFix = input.hider;
  if (hiderFix === null) {
    return { status: "location_unavailable", reason: "missing" };
  }
  const usability = fixUsability(hiderFix, input.now);
  if (!usability.usable) {
    return { status: "location_unavailable", reason: usability.reason };
  }
  const prepared = prepareAnswerMap(map);
  const h = point(hiderFix);
  const accuracyM = hiderFix.accuracyM;
  const basis: Basis = { fixAt: hiderFix.fixAt, accuracyM };

  const q = input.question;
  let result: Computed;
  if (input.question === "radar.choose") {
    const radius = lengthToCmExact(input.distance);
    if (!(radius > 0)) throw new RangeError("radar distance must be > 0");
    result = radar(input.anchor, h, radius, accuracyM);
  } else if ((RADAR_FIXED_IDS as readonly string[]).includes(q)) {
    const def = getQuestion(q);
    const param = def.param as PairedLength;
    const radius = lengthToCmExact(lengthIn(param, input.units));
    const { anchor } = input as { anchor: SeekerPoint };
    result = radar(anchor, h, radius, accuracyM);
  } else if ((THERMOMETER_IDS as readonly string[]).includes(q)) {
    const { start, end } = input as { start: SeekerPoint; end: SeekerPoint };
    result = thermometer(start, end, h, accuracyM);
  } else if ((ADMIN_MATCHING_IDS as readonly string[]).includes(q)) {
    const { anchor } = input as { anchor: SeekerPoint };
    result = matchingDivision(
      prepared,
      Number(q.slice(-1)) as 1 | 2 | 3 | 4,
      anchor,
      h,
    );
  } else if (q === "measuring.sea_level") {
    const { anchor } = input as { anchor: SeekerPoint };
    result = seaLevel(prepared, anchor, h, accuracyM);
  } else if (q in MEASURING_POINT_CATEGORY) {
    const { anchor } = input as { anchor: SeekerPoint };
    const key =
      MEASURING_POINT_CATEGORY[q as keyof typeof MEASURING_POINT_CATEGORY];
    result = measuring(
      key,
      (p) => nearestPoint(prepared, key, p),
      anchor,
      h,
      accuracyM,
    );
  } else if (q in MEASURING_LINE_LAYER) {
    const { anchor } = input as { anchor: SeekerPoint };
    const key = MEASURING_LINE_LAYER[q as keyof typeof MEASURING_LINE_LAYER];
    const layer = prepared.line(key);
    result = measuring(key, (p) => layer.nearest(p), anchor, h, accuracyM);
  } else if (q in MEASURING_AREA_LAYER) {
    const { anchor } = input as { anchor: SeekerPoint };
    const key = MEASURING_AREA_LAYER[q as keyof typeof MEASURING_AREA_LAYER];
    const layer = prepared.area(key);
    result = measuring(key, (p) => layer.distance(p), anchor, h, accuracyM);
  } else {
    throw new RangeError(`question not supported yet: ${q as string}`);
  }
  return { status: "answer", ...result, basis };
}

// ---- Radar -------------------------------------------------------------

function radar(
  anchor: SeekerPoint,
  h: LonLat,
  radiusCm: number,
  accuracyM: number,
): Computed {
  const dCm = geodesicDistanceCm(point(anchor), h);
  // "Within" is inclusive. The measured distance is rounded to whole
  // centimetres; the radius stays exact (¼ mi = 40233.6 cm).
  const marginCm = Math.abs(dCm - radiusCm);
  return {
    answer: dCm <= radiusCm ? "yes" : "no",
    borderline: marginCm < accuracyM * 100,
    marginCm,
    explanation: { kind: "radar", distanceCm: dCm, radiusCm },
  };
}

// ---- Thermometer -------------------------------------------------------

function thermometer(
  start: SeekerPoint,
  end: SeekerPoint,
  h: LonLat,
  accuracyM: number,
): Computed {
  const s = point(start);
  const e = point(end);
  const dS = geodesicDistanceCm(s, h);
  const dE = geodesicDistanceCm(e, h);
  const dSE = geodesicDistanceCm(s, e);
  // Equal distances are colder (rules: "Otherwise, you are colder").
  const answer = dE < dS ? "hotter" : "colder";
  // Distance from H to the bisector of S and E, from the law of cosines
  // (planar; it only feeds the borderline flag). Identical pins have no
  // bisector, so the answer is always borderline.
  const marginCm = dSE === 0 ? 0 : Math.abs(dS * dS - dE * dE) / (2 * dSE);
  return {
    answer,
    borderline: marginCm < accuracyM * 100,
    marginCm,
    explanation: {
      kind: "thermometer",
      startDistanceCm: dS,
      endDistanceCm: dE,
      startEndDistanceCm: dSE,
    },
  };
}

// ---- Matching: administrative divisions --------------------------------

function matchingDivision(
  prepared: PreparedMap,
  level: 1 | 2 | 3 | 4,
  anchor: SeekerPoint,
  h: LonLat,
): Computed {
  const layer = prepared.area(`admin_division_${level}`);
  const seeker = layer.divisionAt(point(anchor));
  const hider = layer.divisionAt(h);
  // Both covered: equal is yes. Exactly one covered: no. Neither: null.
  const answer: AnswerValue = seeker === null && hider === null
    ? "null"
    : seeker !== null && hider !== null && seeker.id === hider.id
    ? "yes"
    : "no";
  return {
    answer,
    borderline: false,
    marginCm: null,
    explanation: { kind: "matching_division", level, seeker, hider },
  };
}

// ---- Measuring ---------------------------------------------------------

function nearestPoint(
  prepared: PreparedMap,
  key: PointCategoryKey,
  p: LonLat,
): NearestFact | null {
  const set = prepared.index.categories.get(key);
  if (set === undefined || set.count === 0) return null;
  const hit = set.index.nearest(p, 1)[0];
  if (hit === undefined) return null;
  return {
    id: hit.id,
    name: set.names[hit.index] ?? null,
    distanceCm: hit.distanceCm,
    at: { lon: set.lon[hit.index]!, lat: set.lat[hit.index]! },
  };
}

function measuring(
  layer: string,
  nearest: (p: LonLat) => NearestFact | null,
  anchor: SeekerPoint,
  h: LonLat,
  hiderAccuracyM: number,
): Computed {
  const seeker = nearest(point(anchor));
  const hider = nearest(h);
  if (seeker === null || hider === null) {
    return {
      answer: "null",
      borderline: false,
      marginCm: null,
      explanation: { kind: "measuring_distance", layer, seeker, hider },
    };
  }
  // Equal is closer (01 Q-RULE-10).
  const marginCm = Math.abs(hider.distanceCm - seeker.distanceCm);
  return {
    answer: hider.distanceCm <= seeker.distanceCm ? "closer" : "further",
    borderline: marginCm < (hiderAccuracyM + anchor.accuracyM) * 100,
    marginCm,
    explanation: { kind: "measuring_distance", layer, seeker, hider },
  };
}

// ---- Measuring: sea level ----------------------------------------------

/** Ground elevation in decimetres: the DEM value rounded to 0.1 m, signed. */
function elevationDm(prepared: PreparedMap, p: LonLat): number {
  const e = prepared.dem.elevationM(p.lon, p.lat);
  if (!Number.isFinite(e)) throw new RangeError("DEM has no value here");
  const dm = Math.sign(e) * Math.round(Math.abs(e) * 10);
  return dm === 0 ? 0 : dm;
}

const SAMPLE_AZIMUTHS = [0, 45, 90, 135, 180, 225, 270, 315];
const SAMPLE_FRACTIONS = [0.5, 1];

/** Range of abs(elevation) in dm over the fix and a ring of points within its accuracy. */
function absRangeDm(
  prepared: PreparedMap,
  p: LonLat,
  accuracyM: number,
): { lo: number; hi: number } {
  const centre = Math.abs(elevationDm(prepared, p));
  let lo = centre;
  let hi = centre;
  if (accuracyM > 0) {
    for (const f of SAMPLE_FRACTIONS) {
      for (const azi of SAMPLE_AZIMUTHS) {
        const q = WGS84.Direct(
          p.lat,
          p.lon,
          azi,
          accuracyM * f,
          GEODESIC_MASK.position,
        );
        const e = Math.abs(
          elevationDm(prepared, quantize({ lon: q.lon2!, lat: q.lat2! })),
        );
        if (e < lo) lo = e;
        if (e > hi) hi = e;
      }
    }
  }
  return { lo, hi };
}

function seaLevel(
  prepared: PreparedMap,
  anchor: SeekerPoint,
  h: LonLat,
  hiderAccuracyM: number,
): Computed {
  const a = point(anchor);
  const seekerDm = elevationDm(prepared, a);
  const hiderDm = elevationDm(prepared, h);
  // Closer to sea level iff abs(e(H)) <= abs(e(A)); equal is closer.
  const closer = Math.abs(hiderDm) <= Math.abs(seekerDm);
  // No metric margin exists. Borderline when moving either fix within its
  // accuracy could flip the answer.
  const hr = absRangeDm(prepared, h, hiderAccuracyM);
  const ar = absRangeDm(prepared, a, anchor.accuracyM);
  const borderline = closer ? hr.hi > ar.lo : hr.lo <= ar.hi;
  return {
    answer: closer ? "closer" : "further",
    borderline,
    marginCm: null,
    explanation: { kind: "measuring_elevation", seekerDm, hiderDm },
  };
}
