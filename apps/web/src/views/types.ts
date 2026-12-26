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

export type {
  GameOverView,
  NextRunView,
  OrderEntry,
  RunDetail,
  RunSummaryModel as RunSummaryView,
} from "../lib/controllers/game-end-model.ts";

/** One run in the list on the Game tab. */
export interface RunListEntry {
  readonly id: string;
  /** 1-based. */
  readonly index: number;
  readonly team: string;
  readonly total: Temporal.Duration;
}

/** What an action of the end of a run is doing: sending, or refused. */
export interface ActionView {
  readonly pending: boolean;
  readonly rejected: boolean;
}

/** Where the end of the run stands, for the status panel (03 §5.11). */
export interface EndStateView {
  readonly endGameStarted: boolean;
  readonly endGameSource: "computed" | "hider_declared" | undefined;
  readonly claim:
    | {
      readonly claimant: "own_side" | "other_side";
      readonly timer: TimerView;
    }
    | undefined;
  readonly disputes: number;
  readonly settling: boolean;
}
