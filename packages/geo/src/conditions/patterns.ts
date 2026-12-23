// Stop patterns and a trail: the next station for U-Turn (02 §5.5), the
// patterns a trail fits, and the pass-through check for Time Traps (02 §5.6).
//
// A pattern is an ordered station list with a route shape (02 §2.9). Its
// direction is the order of the list; a line has one pattern per direction.

import { seconds } from "@jetlag/time";
import { FIX_MAX_AGE } from "../fix.ts";
import {
  compareStableIds,
  geodesicDistanceCm,
  type LonLat,
} from "../geodesic.ts";
import { prepareConditions } from "./prepared.ts";
import { accurateSamples, TRANSIT_LINE_NEAR_M } from "./transit.ts";
import type { ConditionMap, SeekerTrack, TrailSample } from "./types.ts";

/** A sample this close to a Time Trap station counts as a visit (02 §5.6). */
export const TIME_TRAP_VISIT_M = 100;
/**
 * A station this close ahead along the shape counts as reached, not as the
 * next one. GPS cannot tell 10 m before a platform from standing on it, and
 * it keeps a seeker at a station from being told the station is next.
 */
export const STATION_REACHED_M = 10;
/** How far back a trail is looked at to find the pattern it fits. */
export const PATTERN_FIT_WINDOW: Temporal.Duration = seconds(300);
/** A trail must advance at least this far along a pattern to fit it. */
export const PATTERN_FIT_MIN_PROGRESS_M = 50;
/** Backwards jitter along the shape that does not break "moving forward". */
export const PATTERN_FIT_JITTER_M = 30;

const point = (s: { lon: number; lat: number }): LonLat => ({
  lon: s.lon,
  lat: s.lat,
});

export type NextStop = {
  /** Station position in the map's station list. */
  readonly station: number;
  readonly stationId: string;
  /** Position in the pattern's entry list. */
  readonly entry: number;
};

/**
 * The next station where the pattern stops, ahead of `p` along the shape.
 * Pass-through entries (`stops: false`) are skipped. `p` is projected onto
 * the shape; a station less than `STATION_REACHED_M` ahead counts as reached.
 * Null when no stopping entry lies ahead or the shape has no segments.
 */
export function nextStopOnPattern(
  map: ConditionMap,
  pattern: number,
  p: { lon: number; lat: number },
): NextStop | null {
  const prep = prepareConditions(map);
  const geometry = prep.patternGeometry(pattern);
  const view = prep.answer.index.patterns[pattern]!;
  const hit = geometry.project(point(p));
  if (hit === null) return null;
  for (let k = 0; k < view.stations.length; k++) {
    if (
      view.stops[k] && geometry.stationArc[k]! > hit.arcM + STATION_REACHED_M
    ) {
      const station = view.stations[k]!;
      return {
        station,
        stationId: prep.answer.index.stations.ids[station]!,
        entry: k,
      };
    }
  }
  return null;
}

export type PatternFit = {
  readonly pattern: number;
  /** How far the trail advanced along the pattern, metres. */
  readonly progressM: number;
};

/**
 * Patterns that a trail fits: every accurate sample of the last
 * `PATTERN_FIT_WINDOW` before the latest one is within `TRANSIT_LINE_NEAR_M`
 * of the shape, the trail moves forward along it (up to `PATTERN_FIT_JITTER_M`
 * of backwards jitter) and advances at least `PATTERN_FIT_MIN_PROGRESS_M`.
 * Ordered by progress, longest first, then by pattern index.
 *
 * This only suggests; the hider or the seekers confirm the pattern (02 §5.5).
 */
export function suggestPatterns(
  map: ConditionMap,
  samples: readonly TrailSample[],
): PatternFit[] {
  const acc = accurateSamples(samples);
  const latest = acc.at(-1);
  if (latest === undefined) return [];
  const recent = acc.filter((s) =>
    Temporal.Duration.compare(
      latest.fixAt.since(s.fixAt),
      PATTERN_FIT_WINDOW,
    ) <= 0
  );
  if (recent.length < 2) return [];
  const prep = prepareConditions(map);
  const candidates = new Set<number>();
  for (
    const m of prep.patternLines.within(point(latest), TRANSIT_LINE_NEAR_M)
  ) {
    candidates.add(Number(m.id));
  }
  const fits: PatternFit[] = [];
  for (const pattern of [...candidates].sort((a, b) => a - b)) {
    const geometry = prep.patternGeometry(pattern);
    let first: number | null = null;
    let prev = -Infinity;
    let last = 0;
    let onPattern = true;
    for (const s of recent) {
      const hit = geometry.project(point(s));
      if (
        hit === null || hit.distanceM > TRANSIT_LINE_NEAR_M ||
        hit.arcM < prev - PATTERN_FIT_JITTER_M
      ) {
        onPattern = false;
        break;
      }
      first ??= hit.arcM;
      prev = Math.max(prev, hit.arcM);
      last = hit.arcM;
    }
    if (!onPattern || first === null) continue;
    const progressM = last - first;
    if (progressM >= PATTERN_FIT_MIN_PROGRESS_M) {
      fits.push({ pattern, progressM });
    }
  }
  return fits.sort((a, b) =>
    b.progressM - a.progressM || a.pattern - b.pattern
  );
}

// ---- Time Trap pass-through -------------------------------------------------

export type PassThroughEvidence =
  /** A sample within `TIME_TRAP_VISIT_M` of the station. */
  | {
    readonly kind: "near_sample";
    readonly seekerId: string;
    readonly at: Temporal.Instant;
    readonly distanceCm: number;
  }
  /** A trail segment that follows a pattern past the station. */
  | {
    readonly kind: "along_pattern";
    readonly seekerId: string;
    readonly pattern: number;
    readonly from: Temporal.Instant;
    readonly to: Temporal.Instant;
  };

export type PassThrough = {
  readonly passed: boolean;
  readonly evidence: readonly PassThroughEvidence[];
};

/**
 * Whether any seeker visited or passed through a station (02 §5.6): (a) a
 * sample within 100 m of the station, or (b) two consecutive samples, at most
 * `FIX_MAX_AGE` apart, that follow a pattern listing the station and lie on
 * either side of it along the shape, in the pattern's direction. The pattern
 * may pass the station without stopping. It is a hint for the hider, who
 * claims the Time Trap.
 *
 * TODO(GEO-05b): the side of the road for bus stops (stop point direction).
 */
export function detectPassThrough(
  map: ConditionMap,
  stationId: string,
  seekers: readonly SeekerTrack[],
): PassThrough {
  const prep = prepareConditions(map);
  const index = prep.answer.index;
  const station = index.stations.indexOf(stationId);
  if (station < 0) throw new RangeError(`unknown station ${stationId}`);
  const at: LonLat = {
    lon: index.stations.lon[station]!,
    lat: index.stations.lat[station]!,
  };
  const visitCm = TIME_TRAP_VISIT_M * 100;

  // Entries of the station per pattern: (pattern, entry).
  const entries: { pattern: number; entry: number }[] = [];
  index.patterns.forEach((p, pattern) => {
    p.stations.forEach((s, entry) => {
      if (s === station) entries.push({ pattern, entry });
    });
  });

  const evidence: PassThroughEvidence[] = [];
  for (
    const track of [...seekers].sort((a, b) => compareStableIds(a.id, b.id))
  ) {
    const acc = accurateSamples(track.samples);
    for (const s of acc) {
      const d = geodesicDistanceCm(point(s), at);
      if (d <= visitCm) {
        evidence.push({
          kind: "near_sample",
          seekerId: track.id,
          at: s.fixAt,
          distanceCm: d,
        });
      }
    }
    for (let i = 1; i < acc.length; i++) {
      const a = acc[i - 1]!;
      const b = acc[i]!;
      if (
        Temporal.Duration.compare(b.fixAt.since(a.fixAt), FIX_MAX_AGE) > 0
      ) continue;
      for (const { pattern, entry } of entries) {
        const geometry = prep.patternGeometry(pattern);
        const ha = geometry.project(point(a));
        const hb = geometry.project(point(b));
        if (
          ha === null || hb === null ||
          ha.distanceM > TRANSIT_LINE_NEAR_M ||
          hb.distanceM > TRANSIT_LINE_NEAR_M
        ) continue;
        const arc = geometry.stationArc[entry]!;
        if (ha.arcM <= arc && arc <= hb.arcM && ha.arcM < hb.arcM) {
          evidence.push({
            kind: "along_pattern",
            seekerId: track.id,
            pattern,
            from: a.fixAt,
            to: b.fixAt,
          });
        }
      }
    }
  }
  return { passed: evidence.length > 0, evidence };
}
