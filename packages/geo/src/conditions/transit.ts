// The on/off-transit classifier (02 §5.4).
//
// Off transit means: the device says walking or still, or the median speed
// over the last 60 s is below 2.5 m/s and the seeker is not, right now, on a
// transit line at more than 5 m/s. The second clause catches a train that
// has just left a station (slow median, fast now). Everything else is on
// transit. It is a heuristic: it hints, and the hider asserts (02 §5.5).

import { seconds } from "@jetlag/time";
import { FIX_MAX_ACCURACY } from "../fix.ts";
import { geodesicDistanceM, type LonLat } from "../geodesic.ts";
import { prepareConditions } from "./prepared.ts";
import type {
  ConditionMap,
  TrailSample,
  TransitClassification,
} from "./types.ts";

/** Below this median speed a seeker is not on transit. */
export const WALKING_SPEED_MAX_MPS = 2.5;
/** Faster than this on a transit line counts as riding it. */
export const LINE_SPEED_MIN_MPS = 5;
/** "On a transit line": within this distance of a pattern shape. */
export const TRANSIT_LINE_NEAR_M = 30;
/** The speed window. */
export const TRANSIT_WINDOW: Temporal.Duration = seconds(60);
/** Derived speeds need at least this much time between two samples. */
const MIN_DERIVED_DT_S = 1;

const toSeconds = (d: Temporal.Duration): number => d.total("seconds");

const point = (s: TrailSample): LonLat => ({ lon: s.lon, lat: s.lat });

/** Samples with usable accuracy, oldest first. Equal instants keep their order. */
export function accurateSamples(
  samples: readonly TrailSample[],
): TrailSample[] {
  return samples
    .filter((s) =>
      Number.isFinite(s.lat) && Number.isFinite(s.lon) &&
      Number.isFinite(s.accuracyM) && s.accuracyM >= 0 &&
      s.accuracyM <= FIX_MAX_ACCURACY.value
    )
    .map((s, i) => ({ s, i }))
    .sort((a, b) => Temporal.Instant.compare(a.s.fixAt, b.s.fixAt) || a.i - b.i)
    .map((e) => e.s);
}

function medianOf(values: number[]): number {
  const v = [...values].sort((a, b) => a - b);
  const mid = v.length >> 1;
  return v.length % 2 === 1 ? v[mid]! : (v[mid - 1]! + v[mid]!) / 2;
}

/** The speed at `samples[i]`: the device value, else from the previous sample. */
function speedAt(samples: readonly TrailSample[], i: number): number | null {
  const s = samples[i]!;
  if (s.speedMps != null && Number.isFinite(s.speedMps) && s.speedMps >= 0) {
    return s.speedMps;
  }
  if (i === 0) return null;
  const prev = samples[i - 1]!;
  const dt = toSeconds(s.fixAt.since(prev.fixAt));
  if (dt < MIN_DERIVED_DT_S) return null;
  return geodesicDistanceM(point(prev), point(s)) / dt;
}

/**
 * Classify `samples[end]` using the samples up to and including it. `samples`
 * must be the output of `accurateSamples`.
 */
export function classifyAt(
  map: ConditionMap,
  samples: readonly TrailSample[],
  end: number,
): TransitClassification {
  const latest = samples[end];
  if (latest === undefined) return insufficient();
  const activity = latest.activity;
  if (activity === "walking" || activity === "still") {
    return {
      state: "off_transit",
      basis: "activity",
      medianSpeedMps: null,
      latestSpeedMps: null,
      nearLine: null,
    };
  }
  const speeds: number[] = [];
  let latestSpeed: number | null = null;
  for (let i = end; i >= 0; i--) {
    const age = latest.fixAt.since(samples[i]!.fixAt);
    if (Temporal.Duration.compare(age, TRANSIT_WINDOW) >= 0) break;
    const v = speedAt(samples, i);
    if (v === null) continue;
    if (latestSpeed === null) latestSpeed = v;
    speeds.push(v);
  }
  if (speeds.length === 0) return insufficient();
  const median = medianOf(speeds);
  if (median >= WALKING_SPEED_MAX_MPS) {
    return {
      state: "on_transit",
      basis: "fast",
      medianSpeedMps: median,
      latestSpeedMps: latestSpeed,
      nearLine: null,
    };
  }
  let nearLine: boolean | null = null;
  if (latestSpeed! > LINE_SPEED_MIN_MPS) {
    nearLine = prepareConditions(map).patternLines.within(
      point(latest),
      TRANSIT_LINE_NEAR_M,
    ).length > 0;
  }
  const onLine = nearLine === true;
  return {
    state: onLine ? "on_transit" : "off_transit",
    basis: onLine ? "on_line" : "slow",
    medianSpeedMps: median,
    latestSpeedMps: latestSpeed,
    nearLine,
  };
}

function insufficient(): TransitClassification {
  return {
    state: "unknown",
    basis: "insufficient",
    medianSpeedMps: null,
    latestSpeedMps: null,
    nearLine: null,
  };
}

/**
 * Classify a seeker's trail as of its latest sample, or as of the latest
 * sample at or before `at`. Samples with accuracy worse than
 * `FIX_MAX_ACCURACY` are ignored. `unknown` when there is nothing to go on.
 */
export function classifyTransit(
  map: ConditionMap,
  samples: readonly TrailSample[],
  at?: Temporal.Instant,
): TransitClassification {
  let acc = accurateSamples(samples);
  if (at !== undefined) {
    acc = acc.filter((s) => Temporal.Instant.compare(s.fixAt, at) <= 0);
  }
  return classifyAt(map, acc, acc.length - 1);
}
