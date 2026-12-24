// The rules package's `TimeTrapPort` on the geo engine (RULES-11a, RULES-11c;
// 02 §5.6).
//
// A pass counts only if it happened at or after the trap was placed, so the
// seekers' samples before `since` are dropped before the classifier runs. A
// segment that starts before `since` is gone with them: the first sample after
// it has no earlier neighbour to pair with. The adapter reads the tracks that
// the server has received up to now; a late upload that reaches back past
// `since` counts (E-59).
import {
  detectPassThrough,
  type PassThroughEvidence,
  type SeekerTrack,
} from "@jetlag/geo";
import type { PassThroughResult, StationId, TimeTrapPort } from "@jetlag/rules";
import type { GeoMap } from "./maps.ts";

const cmp = Temporal.Instant.compare;

/** When a piece of evidence happened: the sample, or the end of the segment. */
const evidenceAt = (e: PassThroughEvidence): Temporal.Instant =>
  e.kind === "near_sample" ? e.at : e.to;

export class EngineTimeTraps implements TimeTrapPort {
  readonly #map: GeoMap;
  readonly #seekers: () => readonly SeekerTrack[];

  constructor(map: GeoMap, seekers: () => readonly SeekerTrack[]) {
    this.#map = map;
    this.#seekers = seekers;
  }

  passThrough(
    request: {
      readonly stationId: StationId;
      readonly since: Temporal.Instant;
    },
  ): PassThroughResult {
    const tracks = this.#seekers().map((t) => ({
      id: t.id,
      samples: t.samples.filter((s) => cmp(s.fixAt, request.since) >= 0),
    }));
    const found = detectPassThrough(this.#map.map, request.stationId, tracks);
    if (!found.passed) return { passed: false, passedAt: null };
    let first = evidenceAt(found.evidence[0]!);
    for (const e of found.evidence) {
      const at = evidenceAt(e);
      if (cmp(at, first) < 0) first = at;
    }
    return { passed: true, passedAt: first };
  }
}
