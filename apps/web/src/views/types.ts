// The props the game views take (V2-17). The controllers build these from the
// game's snapshot; the views know nothing of where they come from.
import type {
  CardPlayability,
  CardView,
  GamePauseReason,
  HandLimit,
  PowerupChoice,
  PowerupEffect,
  TextContent,
} from "@jetlag/ui";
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

/** The hider's hand as the hand views show it. */
export interface HandPanelView {
  readonly cards: readonly CardView[];
  readonly limit: HandLimit;
  readonly playability: Readonly<Record<string, CardPlayability>>;
  /** Cards in the discard pile. */
  readonly discarded: number;
}

/** A draw offer as the picker shows it. */
export interface OfferPanelView {
  readonly id: string;
  readonly drawn: readonly CardView[];
  readonly keep: number;
  readonly mode: "normal" | "keepAll";
  readonly round?: { readonly index: number; readonly total: number };
  readonly pickBy?: Temporal.Instant;
  readonly handCount: number;
}

/** The Move window as the Map tab shows it. */
export interface MovePanelView {
  readonly timer: TimerView;
  /** The station the hider left, named. Public from the start of the window. */
  readonly original: string | undefined;
  /** The new station the hider declared, named. Hider only. */
  readonly declared: string | undefined;
}

/** What a copy by Duplicate needs after the card to copy is chosen. */
export interface CopyPlanView {
  readonly effect: PowerupEffect;
  readonly choice?: PowerupChoice | undefined;
  readonly moveWindow?: Temporal.Duration | undefined;
}

/** What the play sheet needs for one card of the hand. */
export interface PlayPlanView {
  readonly cardId: string;
  readonly effect: PowerupEffect;
  readonly card: CardView;
  readonly hand: readonly CardView[];
  readonly choice?: PowerupChoice | undefined;
  readonly moveWindow?: Temporal.Duration | undefined;
  readonly copies?: Readonly<Record<string, CopyPlanView>> | undefined;
}

/** What only the hider knows about the expansion curses, in words. */
export interface SecretsView {
  readonly predictions: readonly {
    readonly curseId: string;
    /** The sentence of the question predicted for the next ask. */
    readonly predicted: string | undefined;
    readonly hits: number;
    readonly misses: number;
  }[];
  readonly gilded: readonly {
    readonly curseId: string;
    readonly secret: string | undefined;
    readonly triggered: boolean;
  }[];
  readonly tricksters: readonly {
    readonly curseId: string;
    readonly remaining: number;
    readonly used: boolean;
  }[];
}

/** A game day timer: when the day (or the game) ends, in the room zone. */
export interface DayTimerProps {
  readonly kind: "dayEnd" | "hardOut";
  readonly day: number;
  readonly endsAt: Temporal.ZonedDateTime;
}

/** The two place names of "times in this game are the room time". */
export interface ZoneNoteProps {
  readonly room: string;
  readonly device: string;
}

/** One pause in the Game tab log. */
export interface PauseLogProps {
  readonly id: string;
  readonly name: TextContent;
  readonly reason: GamePauseReason;
  readonly at: Temporal.Instant;
  /** Absent while the pause is open. */
  readonly length: Temporal.Duration | undefined;
}
