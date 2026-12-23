// Authoritative answer computation (02 §4.2.2): radar, thermometer,
// measuring, matching (admin divisions, nearest point feature, landmass,
// street, station name length, transit line) and tentacles.
//
// Pure and deterministic: no clock, randomness or locale. Distances are
// geodesic (GeographicLib), quantized to 1e-7 degrees, rounded to whole
// centimetres before any comparison.

import { getQuestion, lengthIn, type PairedLength } from "@jetlag/rules";
import { fixUsability } from "../fix.ts";
import {
  compareStableIds,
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
  MATCHING_POINT_CATEGORY,
  MEASURING_AREA_LAYER,
  MEASURING_LINE_LAYER,
  MEASURING_POINT_CATEGORY,
  type NearestFact,
  RADAR_FIXED_IDS,
  type SeekerPoint,
  TENTACLE_METRO_ID,
  TENTACLE_METRO_LAYER,
  TENTACLE_POINT_CATEGORY,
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
  // Station-based questions depend on the locked station, not on a fix.
  if (input.question === "matching.station_name_length") {
    return {
      status: "answer",
      ...stationNameLength(
        prepareAnswerMap(map),
        input.hiderStation,
        input.seekerStation,
      ),
      basis: null,
    };
  }
  if (input.question === "matching.transit_line") {
    return {
      status: "answer",
      ...transitLine(prepareAnswerMap(map), input.hiderStation, input.pattern),
      basis: null,
    };
  }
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
  } else if (q in MATCHING_POINT_CATEGORY) {
    const { anchor } = input as { anchor: SeekerPoint };
    const key =
      MATCHING_POINT_CATEGORY[q as keyof typeof MATCHING_POINT_CATEGORY];
    result = matchingNearest(prepared, key, anchor, h, accuracyM);
  } else if (q === "matching.landmass") {
    const { anchor } = input as { anchor: SeekerPoint };
    result = matchingLandmass(prepared, anchor, h);
  } else if (q === "matching.street_or_path") {
    const { anchor } = input as { anchor: SeekerPoint };
    result = matchingStreet(prepared, anchor, h);
  } else if (q in TENTACLE_POINT_CATEGORY || q === TENTACLE_METRO_ID) {
    const { anchor } = input as { anchor: SeekerPoint };
    const param = getQuestion(q).param as PairedLength;
    const radiusCm = lengthToCmExact(lengthIn(param, input.units));
    result = tentacle(prepared, q, anchor, h, radiusCm, accuracyM);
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

// ---- Matching: nearest point feature -----------------------------------

/**
 * Distance from a point to the bisector of its nearest and second nearest
 * feature, from the law of cosines (planar; it only feeds the borderline
 * flag, like the thermometer margin).
 */
function bisectorMarginCm(
  dNearest: number,
  dOther: number,
  dBetween: number,
): number {
  return dBetween === 0
    ? 0
    : Math.abs(dOther * dOther - dNearest * dNearest) / (2 * dBetween);
}

/** Nearest feature of a category, and the distance to the edge of its cell. */
function nearestWithMargin(
  prepared: PreparedMap,
  key: PointCategoryKey,
  p: LonLat,
): { fact: NearestFact | null; marginCm: number | null } {
  const set = prepared.index.categories.get(key);
  if (set === undefined || set.count === 0) {
    return { fact: null, marginCm: null };
  }
  const [first, second] = set.index.nearest(p, 2);
  if (first === undefined) return { fact: null, marginCm: null };
  const at = (i: number) => ({ lon: set.lon[i]!, lat: set.lat[i]! });
  const fact: NearestFact = {
    id: first.id,
    name: set.names[first.index] ?? null,
    distanceCm: first.distanceCm,
    at: at(first.index),
  };
  if (second === undefined) return { fact, marginCm: null };
  const between = geodesicDistanceCm(at(first.index), at(second.index));
  return {
    fact,
    marginCm: bisectorMarginCm(first.distanceCm, second.distanceCm, between),
  };
}

function matchingNearest(
  prepared: PreparedMap,
  key: PointCategoryKey,
  anchor: SeekerPoint,
  h: LonLat,
  hiderAccuracyM: number,
): Computed {
  const s = nearestWithMargin(prepared, key, point(anchor));
  const t = nearestWithMargin(prepared, key, h);
  const explanation = {
    kind: "matching_nearest",
    layer: key,
    seeker: s.fact,
    hider: t.fact,
  } as const;
  if (s.fact === null || t.fact === null) {
    return { answer: "null", borderline: false, marginCm: null, explanation };
  }
  // Either side crossing the edge of its cell could flip the answer.
  const margins = [s.marginCm, t.marginCm].filter((m) => m !== null);
  const marginCm = margins.length === 0 ? null : Math.min(...margins);
  const borderline =
    (s.marginCm !== null && s.marginCm < anchor.accuracyM * 100) ||
    (t.marginCm !== null && t.marginCm < hiderAccuracyM * 100);
  return {
    answer: s.fact.id === t.fact.id ? "yes" : "no",
    borderline,
    marginCm,
    explanation,
  };
}

// ---- Matching: landmass and street -------------------------------------

function matchingLandmass(
  prepared: PreparedMap,
  anchor: SeekerPoint,
  h: LonLat,
): Computed {
  const layer = prepared.area("landmass");
  const seeker = layer.landmassAt(point(anchor));
  const hider = layer.landmassAt(h);
  const answer: AnswerValue = seeker === null || hider === null
    ? "null"
    : seeker.id === hider.id
    ? "yes"
    : "no";
  return {
    answer,
    borderline: false,
    marginCm: null,
    explanation: { kind: "matching_landmass", seeker, hider },
  };
}

function matchingStreet(
  prepared: PreparedMap,
  anchor: SeekerPoint,
  h: LonLat,
): Computed {
  const layer = prepared.streets();
  const seeker = layer.nearest(point(anchor));
  const hider = layer.nearest(h);
  const answer: AnswerValue = seeker === null || hider === null
    ? "null"
    : seeker.id === hider.id
    ? "yes"
    : "no";
  return {
    answer,
    borderline: false,
    marginCm: null,
    explanation: { kind: "matching_street", seeker, hider },
  };
}

// ---- Matching: station name length and transit line --------------------

function stationFact(prepared: PreparedMap, id: string) {
  const stations = prepared.index.stations;
  const i = stations.indexOf(id);
  if (i < 0) throw new RangeError(`unknown station: ${id}`);
  return {
    id,
    name: stations.names[i] ?? null,
    nameLength: stations.nameLength[i]!,
  };
}

function stationNameLength(
  prepared: PreparedMap,
  hiderStation: string,
  seekerStation: string,
): Computed {
  const hider = stationFact(prepared, hiderStation);
  const seeker = stationFact(prepared, seekerStation);
  return {
    answer: hider.nameLength === seeker.nameLength ? "yes" : "no",
    borderline: false,
    marginCm: null,
    explanation: { kind: "matching_station_name_length", seeker, hider },
  };
}

/** Yes iff the hider's station is a stop of the whole pattern (02 open question 11). */
function transitLine(
  prepared: PreparedMap,
  hiderStation: string,
  patternIndex: number,
): Computed {
  const pattern = prepared.index.patterns[patternIndex];
  if (pattern === undefined) {
    throw new RangeError(`unknown pattern: ${patternIndex}`);
  }
  const hider = stationFact(prepared, hiderStation);
  const line = prepared.index.lines[pattern.line]!;
  const { ids, names } = prepared.index.stations;
  const stops = pattern.stations.map((s, i) => ({
    id: ids[s]!,
    name: names[s] ?? null,
    stops: pattern.stops[i] === true,
  }));
  const hiderStops = stops.some((s) => s.stops && s.id === hider.id);
  return {
    answer: hiderStops ? "yes" : "no",
    borderline: false,
    marginCm: null,
    explanation: {
      kind: "matching_transit_line",
      line: { id: line.id, name: line.name },
      headsign: pattern.headsign,
      hider: { id: hider.id, name: hider.name },
      stops,
      hiderStops,
    },
  };
}

// ---- Tentacles ---------------------------------------------------------

/**
 * Tentacle (02 §4.2.2): out of reach when `dist(A, H) > R`; else the nearest
 * feature to H among those within `R` of A. The reach check comes before the
 * empty-set check, and the answer is the nearest feature inside the circle
 * even when the hider's overall nearest lies outside it (02 open question 3).
 */
function tentacle(
  prepared: PreparedMap,
  question: string,
  anchor: SeekerPoint,
  h: LonLat,
  radiusCm: number,
  hiderAccuracyM: number,
): Computed {
  const a = point(anchor);
  const distanceCm = geodesicDistanceCm(a, h);
  const reachMarginCm = Math.abs(distanceCm - radiusCm);
  const inReach = distanceCm <= radiusCm;

  let layer: string;
  let candidates: NearestFact[] = [];
  let nearest: NearestFact | null = null;
  let voronoiMarginCm: number | null = null;
  if (question === TENTACLE_METRO_ID) {
    layer = TENTACLE_METRO_LAYER;
    const lines = prepared.line(TENTACLE_METRO_LAYER);
    candidates = lines.within(a, radiusCm);
    if (inReach && candidates.length > 0) {
      nearest = lines.nearestAmong(h, new Set(candidates.map((c) => c.id)));
    }
  } else {
    const key = TENTACLE_POINT_CATEGORY[
      question as keyof typeof TENTACLE_POINT_CATEGORY
    ];
    layer = key;
    const set = prepared.index.categories.get(key);
    if (set !== undefined && set.count > 0) {
      const at = (i: number) => ({ lon: set.lon[i]!, lat: set.lat[i]! });
      const hits = set.index.within(a, radiusCm / 100 + 0.01)
        .filter((hit) => hit.distanceCm <= radiusCm);
      candidates = hits.map((hit) => ({
        id: hit.id,
        name: set.names[hit.index] ?? null,
        distanceCm: hit.distanceCm,
        at: at(hit.index),
      }));
      if (inReach && hits.length > 0) {
        const ranked = hits
          .map((hit) => ({ hit, cm: geodesicDistanceCm(h, at(hit.index)) }))
          .sort((x, y) => x.cm - y.cm || compareStableIds(x.hit.id, y.hit.id));
        const best = ranked[0]!;
        nearest = {
          id: best.hit.id,
          name: set.names[best.hit.index] ?? null,
          distanceCm: best.cm,
          at: at(best.hit.index),
        };
        const next = ranked[1];
        if (next !== undefined) {
          voronoiMarginCm = bisectorMarginCm(
            best.cm,
            next.cm,
            geodesicDistanceCm(at(best.hit.index), at(next.hit.index)),
          );
        }
      }
    }
  }

  const answer: AnswerValue = !inReach
    ? "not_within_reach"
    : nearest === null
    ? "null"
    : { place: nearest.id };
  const marginCm = voronoiMarginCm === null
    ? reachMarginCm
    : Math.min(reachMarginCm, voronoiMarginCm);
  return {
    answer,
    borderline: marginCm < hiderAccuracyM * 100,
    marginCm,
    explanation: {
      kind: "tentacle",
      layer,
      radiusCm,
      distanceCm,
      candidates,
      nearest,
    },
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
