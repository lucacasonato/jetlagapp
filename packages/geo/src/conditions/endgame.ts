// End-game detection input (02 §5.4, 01 §2.4).
//
// The end game starts when a seeker is inside the zone and off transit.
// This module finds, for every seeker, how long that has held without a
// break. The server passes the longest streak to the rules as
// `DetectEndGame { seekerId, offTransitFor, hidingSpot }`; the rules own the
// `PT30S` debounce (`END_GAME_DEBOUNCE`) and reject a shorter streak. `ready`
// repeats that check so the server can skip the intent.
//
// A streak is a run of accurate samples ending at the latest one, each inside
// the zone and classified off transit, with no gap longer than `FIX_MAX_AGE`
// between neighbours (a longer gap is a period without a usable fix). It
// starts at its first sample, which undercounts rather than overcounts. The
// latest sample must itself be a usable fix at `now`; otherwise the seeker
// has no current state.

import { END_GAME_DEBOUNCE, type UnitSystem } from "@jetlag/rules";
import { FIX_MAX_AGE, isFixUsable } from "../fix.ts";
import { compareStableIds } from "../geodesic.ts";
import { accurateSamples, classifyAt } from "./transit.ts";
import { classifyInZone } from "./zone.ts";
import type {
  ConditionMap,
  SeekerTrack,
  TransitState,
  ZoneSpec,
} from "./types.ts";

export type SeekerEndGameStatus =
  /** No accurate sample, or the latest one is stale. */
  | "no_usable_fix"
  | "outside_zone"
  /** Inside the zone and on transit, or the classifier cannot tell. */
  | "on_transit"
  | "unknown_transit"
  /** Inside and off transit. `offTransitFor` is the streak so far. */
  | "inside_off_transit";

export type SeekerEndGame = {
  readonly seekerId: string;
  readonly status: SeekerEndGameStatus;
  /** Set when `status` is `inside_off_transit`. */
  readonly offTransitFor: Temporal.Duration | null;
};

export type EndGameDetection = {
  readonly seekers: readonly SeekerEndGame[];
  /**
   * The seeker with the longest streak (ties: lowest id), or null when no one
   * is inside the zone and off transit.
   */
  readonly detected: {
    readonly seekerId: string;
    readonly offTransitFor: Temporal.Duration;
    /** `offTransitFor >= END_GAME_DEBOUNCE`. */
    readonly ready: boolean;
  } | null;
  /**
   * No seeker has a usable fix, so the server cannot decide: the hider
   * declares the end game by hand (02 §5.4).
   */
  readonly needsManualDeclaration: boolean;
};

export type EndGameInput = {
  readonly zone: ZoneSpec;
  readonly units: UnitSystem;
  /** The check instant. Fix ages are relative to it. */
  readonly now: Temporal.Instant;
  /** Human seekers on the seeker side. */
  readonly seekers: readonly SeekerTrack[];
};

export function detectEndGame(
  map: ConditionMap,
  input: EndGameInput,
): EndGameDetection {
  const seekers = [...input.seekers]
    .sort((a, b) => compareStableIds(a.id, b.id))
    .map((track) => evaluateSeeker(map, input, track));
  let detected: EndGameDetection["detected"] = null;
  for (const s of seekers) {
    if (s.offTransitFor === null) continue;
    if (
      detected === null ||
      Temporal.Duration.compare(s.offTransitFor, detected.offTransitFor) > 0
    ) {
      detected = {
        seekerId: s.seekerId,
        offTransitFor: s.offTransitFor,
        ready:
          Temporal.Duration.compare(s.offTransitFor, END_GAME_DEBOUNCE) >= 0,
      };
    }
  }
  return {
    seekers,
    detected,
    needsManualDeclaration: seekers.every((s) => s.status === "no_usable_fix"),
  };
}

function evaluateSeeker(
  map: ConditionMap,
  input: EndGameInput,
  track: SeekerTrack,
): SeekerEndGame {
  const { zone, units, now } = input;
  const samples = accurateSamples(track.samples).filter((s) =>
    Temporal.Instant.compare(s.fixAt, now) <= 0
  );
  const end = samples.length - 1;
  const latest = samples[end];
  const result = (
    status: SeekerEndGameStatus,
    offTransitFor: Temporal.Duration | null = null,
  ): SeekerEndGame => ({ seekerId: track.id, status, offTransitFor });
  if (latest === undefined || !isFixUsable(latest, now)) {
    return result("no_usable_fix");
  }

  const stateAt = (i: number): "ok" | "outside" | TransitState => {
    const s = samples[i]!;
    if (!classifyInZone(zone, units, s).inside) return "outside";
    const t = classifyAt(map, samples, i).state;
    return t === "off_transit" ? "ok" : t;
  };

  const current = stateAt(end);
  if (current === "outside") return result("outside_zone");
  if (current === "on_transit") return result("on_transit");
  if (current === "unknown") return result("unknown_transit");

  let start = end;
  while (start > 0) {
    const gap = samples[start]!.fixAt.since(samples[start - 1]!.fixAt);
    if (Temporal.Duration.compare(gap, FIX_MAX_AGE) > 0) break;
    if (stateAt(start - 1) !== "ok") break;
    start--;
  }
  return result(
    "inside_off_transit",
    latest.fixAt.since(samples[start]!.fixAt),
  );
}
