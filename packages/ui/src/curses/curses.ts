// View types of the curse components (04 §5.6, §5.9.8, §5.9.9). The screens
// build them from the run's curse projection (RULES-09 to RULES-11). The
// text of a curse, its cost and its condition come from the content catalogs,
// bound to the size and units of the game before they get here.

import type { IconName } from "@jetlag/tokens";
import type { CardAction, CardView } from "../cards/cards.ts";
import type { ChecklistStatus } from "../inputs/types.ts";
import type { TextContent } from "../msg.ts";
import type { CountdownKind, PauseReason } from "../time/countdown.ts";

export type { CardAction };

/** The states of a curse (04 §5.9.8). */
export const CURSE_STATES = [
  "casting",
  "castQueued",
  "active",
  "activeBlocking",
  "awaitingVerification",
  "cleared",
  "expired",
  "autoCleared",
  "penaltyAwarded",
  "cancelled",
] as const;
export type CurseState = (typeof CURSE_STATES)[number];

export const CURSE_VARIANTS = ["full", "compact", "feed"] as const;
export type CurseVariant = (typeof CURSE_VARIANTS)[number];

/** A state that has ended: no timers run and no actions apply. */
export const ENDED_STATES: ReadonlySet<CurseState> = new Set<CurseState>([
  "cleared",
  "expired",
  "autoCleared",
  "penaltyAwarded",
  "cancelled",
]);

export function isEnded(state: CurseState): boolean {
  return ENDED_STATES.has(state);
}

/** The glyph that backs up each state, so it is never told by colour. */
export const STATE_ICONS: Readonly<Record<CurseState, IconName>> = {
  casting: "ui.info",
  castQueued: "sync.cloudOff",
  active: "card.curse",
  activeBlocking: "ui.lock",
  awaitingVerification: "time.hourglass",
  cleared: "ui.success",
  expired: "time.clock",
  autoCleared: "ui.success",
  penaltyAwarded: "ui.warning",
  cancelled: "ui.close",
};

export const STATE_KEYS: Readonly<Record<CurseState, string>> = {
  casting: "game.curse.state.casting",
  castQueued: "game.curse.state.castQueued",
  active: "game.curse.state.active",
  activeBlocking: "game.curse.state.activeBlocking",
  awaitingVerification: "game.curse.state.awaitingVerification",
  cleared: "game.curse.state.cleared",
  expired: "game.curse.state.expired",
  autoCleared: "game.curse.state.autoCleared",
  penaltyAwarded: "game.curse.state.penaltyAwarded",
  cancelled: "game.curse.state.cancelled",
};

/** A timer of a curse: its duration, a cooldown or a freeze. */
export interface CurseTimer {
  readonly id: string;
  readonly kind: CountdownKind;
  readonly label: TextContent;
  readonly deadline: Temporal.Instant;
  readonly startedAt?: Temporal.Instant | undefined;
  readonly remainingAtPause?: Temporal.Duration | undefined;
  readonly pausedAt?: Temporal.Instant | undefined;
  readonly pausedReason?: PauseReason | undefined;
}

/** "Questions affected 1 of 3", "Losses 1 of 2". */
export interface CurseCounter {
  readonly id: string;
  readonly label: TextContent;
  readonly done: number;
  readonly total: number;
}

/** One condition to clear the curse, or to cast it. */
export interface CurseCondition {
  readonly id: string;
  readonly label: TextContent;
  readonly status: ChecklistStatus;
  /** Decided from the pinned map. */
  readonly computed?:
    | { readonly value?: TextContent | undefined; readonly mapVersion: string }
    | undefined;
  /** The condition needs evidence that has not come yet. */
  readonly needsEvidence?: boolean | undefined;
}

/** A piece of evidence or a payment, as the feed shows it. */
export interface EvidenceView {
  readonly id: string;
  readonly kind: "photo" | "video" | "text" | "number";
  /** A picture the server made for this viewer. */
  readonly src?: string | undefined;
  readonly alt: TextContent;
  readonly caption?: TextContent | undefined;
}

/** How the cost of a cast curse was paid (04 §5.9.8). */
export interface CostRecord {
  /** How many cards were discarded. */
  readonly discardedCount?: number | undefined;
  /**
   * The cards themselves, for the hider's side only. A seeker's projection
   * does not have them to pass.
   */
  readonly discardedCards?: readonly CardView[] | undefined;
  readonly evidence?: readonly EvidenceView[] | undefined;
  /** A recorded count, duration or category, as text. */
  readonly record?: TextContent | undefined;
  readonly dice?: {
    readonly face: number;
    readonly source: "server" | "physical";
  } | undefined;
}

/** The penalty a curse can award (an egg that cracked, a lemon that fell). */
export interface CursePenalty {
  readonly label: TextContent;
  readonly award: Temporal.Duration;
  readonly awarded: boolean;
}
