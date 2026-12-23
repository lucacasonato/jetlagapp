// Awards, settlement prompts and the score record of a run (01 §2.2, §7.2).
//
// During settlement both sides see the open watches ("is the egg intact?").
// Seekers answer; a failure becomes an award. The hider may also assign each
// Duplicate to a time bonus. Then the run is scored, and the score is final
// after a `PT5M` dispute window.
import { minutes, ZERO } from "@jetlag/time";
import type { CardDefId } from "../catalog/card-schema.ts";
import type { CardId } from "../deck/state.ts";
import type { DomainEvent, EventActor, Id, Intent } from "../harness.ts";
import { defineVisibility } from "../visibility.ts";
import type {
  AwardSource,
  BonusAward,
  DuplicateAssignment,
  RunScore,
} from "./score.ts";

export type WatchId = Id<"Watch">;

/** The window after scoring in which the score can be disputed (§7.2). */
export const SCORE_DISPUTE_WINDOW = minutes(5);

/**
 * Game clock the hider has, from the start of settlement, to resolve an open
 * offer, an over-limit hand and the Duplicate assignment. Then the server
 * does it (outage grace extends it).
 */
export const SETTLEMENT_RESOLVE_WINDOW = minutes(5);

/**
 * A condition the seekers confirm at settlement. Its prompt text is the
 * content key `game.settlement.watch.<failure>`.
 */
export interface SettlementWatch {
  id: WatchId;
  failure: string;
  /** Awarded when the watch failed. */
  award: Temporal.Duration;
  defId: CardDefId;
  answer: "intact" | "failed" | null;
}

export interface ScoringState {
  awards: readonly BonusAward[];
  watches: readonly SettlementWatch[];
  assignments: readonly DuplicateAssignment[];
  score: RunScore | null;
  /** Outage time added to `SETTLEMENT_RESOLVE_WINDOW` (PLAN R15). */
  settlementExtra: Temporal.Duration;
  /** 0 until scored. A correction scores again with the next number. */
  scoreVersion: number;
}

export function emptyScoring(): ScoringState {
  return {
    awards: [],
    watches: [],
    assignments: [],
    settlementExtra: ZERO,
    score: null,
    scoreVersion: 0,
  };
}

export type ScoringEvent =
  | DomainEvent<"WatchRegistered", {
    watchId: WatchId;
    failure: string;
    award: Temporal.Duration;
    defId: CardDefId;
  }>
  | DomainEvent<"SettlementPromptAnswered", {
    watchId: WatchId;
    failed: boolean;
    answeredBy: EventActor;
  }>
  | DomainEvent<"BonusAwarded", {
    awardId: Id<"BonusAward">;
    source: AwardSource;
    amount: Temporal.Duration;
  }>
  | DomainEvent<"DuplicateAssigned", DuplicateAssignment>
  | DomainEvent<"SettlementWindowExtended", {
    from: Temporal.Instant;
    to: Temporal.Instant;
    extendBy: Temporal.Duration;
  }>
  | DomainEvent<"RunScoreFinalized", { version: number }>;

export type ScoringEventType = ScoringEvent["type"];

const PUBLIC = { visibility: "public", reveals: [] } as const;

/** Awards and prompts are public (01 §9). The Duplicate choice is silent. */
export const scoringVisibility = defineVisibility<ScoringEvent>({
  WatchRegistered: PUBLIC,
  SettlementPromptAnswered: PUBLIC,
  BonusAwarded: PUBLIC,
  DuplicateAssigned: {
    visibility: "hider_team",
    reveals: [{ kind: "end_of_run", project: "full" }],
  },
  SettlementWindowExtended: PUBLIC,
  RunScoreFinalized: PUBLIC,
});

export type ScoringIntent =
  // System: curses and powerups register watches and award time.
  | Intent<"RegisterWatch", {
    watchId: WatchId;
    failure: string;
    award: Temporal.Duration;
    defId: CardDefId;
  }>
  | Intent<"AwardBonus", {
    source: AwardSource;
    amount: Temporal.Duration;
  }>
  // Either side, in settlement. The hider side can only report a failure.
  | Intent<"AnswerSettlementPrompt", { watchId: WatchId; failed: boolean }>
  // Hider team, in settlement.
  | Intent<"AssignDuplicate", {
    duplicateCardId: CardId;
    copiesCardId: CardId;
  }>;

export const SCORING_INTENT_TYPES: ReadonlySet<string> = new Set<
  ScoringIntent["type"]
>([
  "RegisterWatch",
  "AwardBonus",
  "AnswerSettlementPrompt",
  "AssignDuplicate",
]);

export function evolveScoring(
  state: ScoringState,
  event: ScoringEvent,
): ScoringState {
  switch (event.type) {
    case "WatchRegistered": {
      const { watchId, ...rest } = event.payload;
      return {
        ...state,
        watches: [...state.watches, { id: watchId, ...rest, answer: null }],
      };
    }

    case "SettlementPromptAnswered":
      return {
        ...state,
        watches: state.watches.map((w) =>
          w.id === event.payload.watchId
            ? { ...w, answer: event.payload.failed ? "failed" : "intact" }
            : w
        ),
      };

    case "BonusAwarded":
      return {
        ...state,
        awards: [...state.awards, {
          id: event.payload.awardId,
          source: event.payload.source,
          amount: event.payload.amount,
          status: "awarded",
          awardedAt: event.at,
        }],
      };

    case "DuplicateAssigned":
      return {
        ...state,
        assignments: [
          ...state.assignments.filter((a) =>
            a.duplicateCardId !== event.payload.duplicateCardId
          ),
          event.payload,
        ],
      };

    case "SettlementWindowExtended":
      return {
        ...state,
        settlementExtra: state.settlementExtra.add(event.payload.extendBy),
      };

    case "RunScoreFinalized":
      return state.score === null ||
          state.scoreVersion !== event.payload.version
        ? state
        : { ...state, score: { ...state.score, finalizedAt: event.at } };
  }
}
