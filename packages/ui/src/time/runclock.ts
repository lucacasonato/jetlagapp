// The hider's run clock (04 §5.9.2; D7): what to show and what a viewer may
// see. Pure functions. The hider clock is derived by the rules from the event
// log (game clock minus Move windows and overdue questions); the component only
// adds the time since `runningSince` while it runs.

import { ZERO } from "@jetlag/time";
import type { ViewerRole } from "../context/game.ts";
import type { PauseReason } from "./countdown.ts";

export const RUN_CLOCK_STATES = [
  "notStarted",
  "running",
  "paused",
  "stopped",
] as const;
export type RunClockState = (typeof RUN_CLOCK_STATES)[number];

export const RUN_CLOCK_VARIANTS = ["hero", "compact", "seekerView"] as const;
export type RunClockVariant = (typeof RUN_CLOCK_VARIANTS)[number];

/** Time bonuses the hider holds or has won. Hider only. */
export interface RunBonuses {
  /** Time bonus cards in hand. */
  readonly inHand: Temporal.Duration;
}

export interface RunClockInput {
  readonly state: RunClockState;
  /** The hider clock as of `runningSince` (or as of the stop or pause). */
  readonly elapsed: Temporal.Duration;
  readonly runningSince?: Temporal.Instant | undefined;
  /** Server time. */
  readonly now: Temporal.Instant;
}

/** The hider clock now. It only moves while the state is `running`. */
export function runClockTotal(input: RunClockInput): Temporal.Duration {
  if (input.state === "notStarted") return ZERO;
  if (input.state !== "running" || input.runningSince === undefined) {
    return input.elapsed;
  }
  const since = input.now.since(input.runningSince);
  const moved = Temporal.Duration.compare(since, ZERO) < 0 ? ZERO : since;
  return input.elapsed.add(moved).round({ largestUnit: "hour" });
}

/**
 * The bonuses a viewer may see. Only the hider sees their own, and only in
 * the hero and compact variants. A seeker, a spectator and the seeker view get
 * nothing, whatever was passed in (privacy review, 04 §6.7).
 */
export function visibleBonuses(
  viewer: ViewerRole,
  variant: RunClockVariant,
  bonuses: RunBonuses | undefined,
): RunBonuses | undefined {
  if (viewer !== "hider" || variant === "seekerView") return undefined;
  if (bonuses === undefined) return undefined;
  return Temporal.Duration.compare(bonuses.inHand, ZERO) > 0
    ? bonuses
    : undefined;
}

export interface PauseInterval {
  readonly start: Temporal.Instant;
  readonly end?: Temporal.Instant | undefined;
  readonly reason: PauseReason;
}

/** The pause that is open at the end of the list, if any. */
export function openPause(
  intervals: readonly PauseInterval[],
): PauseInterval | undefined {
  const last = intervals.at(-1);
  return last !== undefined && last.end === undefined ? last : undefined;
}
