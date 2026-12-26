// The props the game views take (V2-17). The controllers build these from the
// game's snapshot; the views know nothing of where they come from.
import type { Station } from "../lib/station-list.ts";

export type { Station };

export type StationsView =
  | { readonly kind: "idle" | "loading" | "unavailable" }
  | { readonly kind: "ready"; readonly list: readonly Station[] };

/** A game-clock countdown. A frozen one carries what was left. */
export interface TimerView {
  readonly deadline: Temporal.Instant;
  readonly startedAt: Temporal.Instant;
  readonly remainingAtPause?: Temporal.Duration | undefined;
  readonly pausedAt?: Temporal.Instant | undefined;
}

export interface RunClockProps {
  readonly state: "notStarted" | "running" | "paused" | "stopped";
  readonly elapsed: Temporal.Duration;
  readonly runningSince?: Temporal.Instant | undefined;
}

/** What the hider's station choice is doing. */
export interface DeclareView {
  /** The declared station's id, once the server has it. */
  readonly declared: string | undefined;
  /** Sent and not yet confirmed, or waiting for a connection. */
  readonly pending: string | undefined;
  /** The server refused the last choice. */
  readonly rejected: boolean;
}
