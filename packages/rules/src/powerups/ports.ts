// What the powerups need from outside (01 §3.6, §8.2, 02 §5.6).
//
// `TimeTrapPort` is implemented on the server over the geo package's
// `detectPassThrough` and the seekers' stored tracks. This package does not
// import `@jetlag/geo`.
import type { StationId } from "../run/state.ts";

/** The classifier's verdict on one station. */
export interface PassThroughResult {
  /** A seeker visited the station or passed through it along a line. */
  readonly passed: boolean;
  /**
   * When the first such pass happened, on the seeker's track (the sample, or
   * the end of the trail segment). `null` when `passed` is false. A late
   * track can put it well before `now` (E-59).
   */
  readonly passedAt: Temporal.Instant | null;
}

export interface TimeTrapPort {
  /**
   * Whether any seeker visited or passed through `stationId` at or after
   * `since` (the placement; an earlier pass does not count). The adapter
   * reads the tracks it has received up to now.
   */
  passThrough(request: {
    readonly stationId: StationId;
    readonly since: Temporal.Instant;
  }): PassThroughResult;
}
