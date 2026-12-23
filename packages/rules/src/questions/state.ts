// Question state, events and intents (01 §1.6, §2.2, §2.5, §4).
//
// The state lives on the run record (`RunRecord.questions`). The engine in
// `engine.ts` decides and folds. Hider-derived data (the computation, the true
// provenance) sits in events that only the hider team sees, until the run is
// revealed (01 §9).
import { ZERO } from "@jetlag/time";
import type { DomainEvent, Id, Intent } from "../harness.ts";
import { defineVisibility, pick } from "../visibility.ts";
import type {
  QuestionCategory,
  QuestionDefId,
  QuestionReward,
} from "../catalog/questions.ts";
import type { Length } from "../units.ts";
import type { MembershipId } from "../game/state.ts";
import type { GeoPoint, RunId } from "../run/state.ts";

export type QuestionId = Id<"Question">;
export type MediaId = Id<"Media">;

/** A location fix with its accuracy and capture time (R11). */
export interface GeoFix extends GeoPoint {
  accuracyM: number;
  fixAt: Temporal.Instant;
}

/** Facts derived from the seekers' inputs only. Public (§4.7). */
export type SeekerSideFacts = Readonly<Record<string, unknown>>;

/** The transit classifier's reading of the seekers (§8.1 K). */
export interface TransitState {
  onMovingTransit: boolean;
  /** One route pattern with high confidence, or `null`. */
  routePattern: string | null;
  /** In a vehicle, moving or not. Absent: unknown. */
  onTransit?: boolean;
  /** On a platform or in a building of a station of the referee map. */
  inStationArea?: boolean;
}

/** An answer the geo engine can compute. */
export type ComputedAnswer =
  | { kind: "yes" | "no" }
  | { kind: "closer" | "further" }
  | { kind: "hotter" | "colder" }
  | { kind: "place"; featureId: string }
  | { kind: "not_within_reach" }
  | { kind: "null" };

export type CannotAnswerReason =
  | "subject_not_in_zone"
  | "end_game_vantage_unreachable";

export type QuestionAnswer =
  | ComputedAnswer
  | { kind: "photo"; mediaIds: readonly MediaId[] }
  | { kind: "cannot_answer"; reason: CannotAnswerReason };

export type AnswerProvenance =
  | "computed"
  | "trickster_override"
  | "asserted_location_unavailable"
  | "human";

/** What seekers see. An override shows as `computed` (or `human` for a photo, §4.8). */
export type PublicProvenance = Exclude<AnswerProvenance, "trickster_override">;

export type AutoOutcome = "gilded_veto" | "void_veto" | "chasm_randomized";

/**
 * Pending and Overdue block new questions. `rewarding` does not (§2.5).
 * `closed` is final.
 */
export type QuestionStatus = "pending" | "overdue" | "rewarding" | "closed";

/** How a question ended up. `null` while it is open. */
export type QuestionOutcome =
  | "answered"
  | "answered_late"
  | "cannot_answer"
  | "vetoed"
  | "auto_vetoed"
  | "randomized_away"
  | "cancelled";

/** Outcomes that count for the repeat-ask cost (§4.5). */
export const COUNTED_OUTCOMES: ReadonlySet<QuestionOutcome> = new Set([
  "answered",
  "answered_late",
  "cannot_answer",
  "vetoed",
  "auto_vetoed",
]);

export interface QuestionDeadline {
  startedAt: Temporal.Instant;
  duration: Temporal.Duration;
  /** Outage grace (R15) adds to the duration. */
  extension: Temporal.Duration;
}

export interface ThermometerPins {
  startFix: GeoFix;
  startManual: boolean;
  endFix: GeoFix;
  endManual: boolean;
  startedAt: Temporal.Instant;
}

/** The thermometer travel phase. It is not a pending question (§4.4.4). */
export interface OpenThermometer {
  catalogId: QuestionDefId;
  startFix: GeoFix;
  startManual: boolean;
  startedAt: Temporal.Instant;
}

export type ComputationStatus = "ok" | "location_missing" | "location_stale";

export interface AnswerComputationRecord {
  id: string;
  computedAt: Temporal.Instant;
  status: ComputationStatus;
  hiderFix: GeoFix | null;
  answer: ComputedAnswer | null;
  borderline: boolean;
  trace: unknown;
}

export interface SentAnswer {
  answer: QuestionAnswer;
  publicProvenance: PublicProvenance;
  /** The true provenance. Only the hider team's stream carries it. */
  provenance: AnswerProvenance | null;
  sentBy: MembershipId;
  /** Server receipt time. Judges the deadline (R9). */
  receivedAt: Temporal.Instant;
  late: boolean;
}

export interface QuestionRecord {
  id: QuestionId;
  runId: RunId;
  catalogId: QuestionDefId;
  category: QuestionCategory;
  answerSource: "computed" | "human";
  askedBy: MembershipId;
  askedAt: Temporal.Instant;
  askLocation: GeoFix;
  /** A manual pin: shown to everyone as seeker-asserted. */
  askLocationManual: boolean;
  customRadius: Length | null;
  thermometer: ThermometerPins | null;
  routePattern: string | null;
  seekerSideFacts: SeekerSideFacts;
  /** 1 for the first ask in the run (§4.5). */
  repetition: number;
  replacedQuestionId: QuestionId | null;
  /** The Trickster instance this question is in the window of. Public. */
  tricksterWindow: string | null;
  status: QuestionStatus;
  outcome: QuestionOutcome | null;
  deadline: QuestionDeadline;
  /** Reminders emitted so far (§3.4). */
  remindersSent: number;
  /** When the deadline passed, while overdue. */
  overdueSince: Temporal.Instant | null;
  /** The latest computation. Hider-only; absent in a seeker's folded view. */
  computation: AnswerComputationRecord | null;
  computations: number;
  answer: SentAnswer | null;
  /** Set by the asserted-answer check (§4.7). */
  assertedChecked: boolean;
  closedAt: Temporal.Instant | null;
}

export const isOpen = (q: QuestionRecord): boolean =>
  q.status === "pending" || q.status === "overdue";

// ---------------------------------------------------------------------------
// Events

type QEv<T extends string, P> = DomainEvent<T, P>;

export interface QuestionAskedPayload {
  questionId: QuestionId;
  catalogId: QuestionDefId;
  category: QuestionCategory;
  answerSource: "computed" | "human";
  askedBy: MembershipId;
  askLocation: GeoFix;
  askLocationManual: boolean;
  customRadius: Length | null;
  thermometer: ThermometerPins | null;
  routePattern: string | null;
  /** The classifier said no and the seekers overrode it (flagged to all). */
  transitOverride: boolean;
  seekerSideFacts: SeekerSideFacts;
  repetition: number;
  replacedQuestionId: QuestionId | null;
  tricksterWindow: string | null;
  /** The full deadline from this event, on the game clock. */
  deadline: Temporal.Duration;
}

export type QuestionEvent =
  | QEv<"ThermometerStarted", {
    catalogId: QuestionDefId;
    startFix: GeoFix;
    startManual: boolean;
    startedBy: MembershipId;
    /** Randomize made it longer: the same pin, a new distance (E-11). */
    reopenedFrom: QuestionId | null;
  }>
  | QEv<"ThermometerCancelled", Record<string, never>>
  | QEv<"QuestionAsked", QuestionAskedPayload>
  | QEv<"QuestionAutoResolved", {
    questionId: QuestionId;
    outcome: AutoOutcome;
  }>
  | QEv<"AnswerComputed", {
    questionId: QuestionId;
    computationId: string;
    status: ComputationStatus;
    hiderFix: GeoFix | null;
    answer: ComputedAnswer | null;
    borderline: boolean;
    trace: unknown;
  }>
  | QEv<"QuestionVetoed", { questionId: QuestionId; cardId: string | null }>
  | QEv<"QuestionRandomized", {
    questionId: QuestionId;
    replacementId: QuestionId | null;
    via: "card" | "chasm";
    cardId: string | null;
    pick: QuestionDefId;
    poolSize: number;
    /** A physical die roll, when the room plays with real dice. */
    roll: number | null;
  }>
  | QEv<"QuestionDeadlinePassed", { questionId: QuestionId }>
  | QEv<"DeadlineReminderDue", {
    questionId: QuestionId;
    /** From the deadline: -PT2M, -PT30S, PT0S, PT2M, PT4M, ... */
    offset: Temporal.Duration;
  }>
  | QEv<"QuestionAnswered", {
    questionId: QuestionId;
    answer: QuestionAnswer;
    publicProvenance: PublicProvenance;
    late: boolean;
    receivedAt: Temporal.Instant;
    /**
     * Late, and the deadline passed before the timer event was written: the
     * overdue interval starts here.
     */
    overdueSince: Temporal.Instant | null;
  }>
  | QEv<"QuestionAnswerProvenance", {
    questionId: QuestionId;
    provenance: AnswerProvenance;
    computationId: string | null;
    answerFix: GeoFix | null;
    /** The value the hider's device computed, when it differed from the server's. */
    clientAnswerDiffered: boolean;
    /** The computed answer behind a Trickster override. */
    computedAnswer: ComputedAnswer | null;
    tricksterInstance: string | null;
    sentBy: MembershipId;
    clientCreatedAt: Temporal.Instant | null;
  }>
  | QEv<"AssertedAnswerChecked", {
    questionId: QuestionId;
    asserted: QuestionAnswer;
    computed: ComputedAnswer | null;
    matches: boolean | null;
  }>
  // The reward is dealt by RULES-07. This says what was earned, before the
  // modifiers of §6.4.
  | QEv<"QuestionRewardEarned", {
    questionId: QuestionId;
    category: QuestionCategory;
    repetition: number;
    /** One draw-keep step per repetition (§4.5). */
    steps: readonly QuestionReward[];
    soothsayerFactor: number;
    chaliceBonusDraw: number;
  }>
  | QEv<"QuestionClosed", { questionId: QuestionId }>
  | QEv<"QuestionDeadlinesExtended", {
    from: Temporal.Instant;
    to: Temporal.Instant;
    extendBy: Temporal.Duration;
    questionIds: readonly QuestionId[];
  }>;

export type QuestionEventType = QuestionEvent["type"];

const PUBLIC = { visibility: "public", reveals: [] } as const;
const REVEAL_AT_END = [{ kind: "end_of_run", project: "full" }] as const;

/**
 * Visibility of the question events (01 §2.2, §9).
 *
 * - The question, its ask location, the thermometer pins, the seeker-side
 *   facts, the sent answer and its public provenance are public.
 * - Computations, the true provenance (a Trickster override and the computed
 *   value behind it) and the asserted-answer check are not. Seekers see
 *   nothing of them, not even that they exist, until `RunRevealed`.
 * - Trickster (R12): `tricksterWindow` is public on `QuestionAsked` for every
 *   question in the window. `QuestionAnswered` has the same shape for a lie
 *   and a truth, so the marker carries no information.
 * - The card behind a veto or randomize is hider-team only. Reminders are
 *   hider-team only, except the one at T+0.
 * - The reward event carries the Soothsayer factor, so seekers get only the
 *   question id.
 */
export const questionVisibility = defineVisibility<QuestionEvent>({
  ThermometerStarted: PUBLIC,
  ThermometerCancelled: PUBLIC,
  QuestionAsked: PUBLIC,
  QuestionAutoResolved: PUBLIC,
  AnswerComputed: { visibility: "hider_team", reveals: REVEAL_AT_END },
  QuestionVetoed: {
    visibility: "hider_team",
    redact: (p) => pick(p, ["questionId"]),
    reveals: REVEAL_AT_END,
  },
  QuestionRandomized: {
    visibility: "hider_team",
    redact: (p) =>
      pick(p, [
        "questionId",
        "replacementId",
        "via",
        "pick",
        "poolSize",
        "roll",
      ]),
    reveals: REVEAL_AT_END,
  },
  QuestionDeadlinePassed: PUBLIC,
  DeadlineReminderDue: {
    visibility: "hider_team",
    visibilityWhen: (p) =>
      Temporal.Duration.compare(p.offset, ZERO) === 0 ? "public" : "hider_team",
    reveals: REVEAL_AT_END,
  },
  QuestionAnswered: PUBLIC,
  QuestionAnswerProvenance: {
    visibility: "hider_team",
    reveals: REVEAL_AT_END,
  },
  AssertedAnswerChecked: { visibility: "server_only", reveals: REVEAL_AT_END },
  QuestionRewardEarned: {
    visibility: "hider_team",
    redact: (p) => pick(p, ["questionId"]),
    reveals: REVEAL_AT_END,
  },
  QuestionClosed: PUBLIC,
  QuestionDeadlinesExtended: PUBLIC,
});

// ---------------------------------------------------------------------------
// Intents. The actor is the intent's membership (`ctx.actor`).

export type SendAnswerHow =
  /** The server recomputes with `answerFix` and sends its own value. */
  | {
    how: "computed";
    answerFix: GeoFix;
    /** What the hider's device computed. A mismatch is logged. */
    clientAnswer?: ComputedAnswer;
  }
  /** No usable anchor fix on the device. The server checks its own (§4.7). */
  | {
    how: "asserted";
    answer: QuestionAnswer;
    /** The server's latest anchor fix, pinned by the server. */
    serverAnchorFix: GeoFix | null;
  }
  /** Photo questions: a photo or "cannot answer". */
  | { how: "human"; answer: QuestionAnswer }
  /** Curse of the Trickster (§4.8). */
  | {
    how: "override";
    answer: QuestionAnswer;
    answerFix: GeoFix | null;
  };

export type QuestionIntent =
  | Intent<"StartThermometer", {
    catalogId: QuestionDefId;
    startFix: GeoFix;
    manualPin: boolean;
    clientCreatedAt?: Temporal.Instant;
  }>
  | Intent<"CancelThermometer", Record<string, never>>
  | Intent<"AskQuestion", {
    catalogId: QuestionDefId;
    /** For a thermometer this is the end pin. */
    askFix: GeoFix;
    manualPin: boolean;
    /** Judges the fix's age (the tap), never the deadline. */
    clientCreatedAt?: Temporal.Instant;
    customRadius?: Length;
    routePattern?: string;
    /** The seekers override the transit classifier (flagged to everyone). */
    transitOverride?: boolean;
    /** The anchor's latest fix, pinned by the server, for the first computation. */
    hiderFix: GeoFix | null;
  }>
  | Intent<
    "SendAnswer",
    & { questionId: QuestionId; clientCreatedAt?: Temporal.Instant }
    & SendAnswerHow
  >
  // Hider team (manual refresh), or the system on a new anchor fix.
  | Intent<"RefreshComputation", {
    questionId: QuestionId;
    hiderFix: GeoFix | null;
  }>
  // System only. The Veto and Randomize card plays (`PlayVeto` and
  // `PlayRandomize`, RULES-08) validate the card in hand, then call these.
  | Intent<"ApplyVeto", { questionId: QuestionId; cardId: string | null }>
  | Intent<"ApplyRandomize", {
    questionId: QuestionId;
    via: "card" | "chasm";
    cardId: string | null;
    /** From the pool (`randomizePool`), drawn by the server's seeded RNG. */
    pick: QuestionDefId;
    roll?: number;
    /** Needed when the pick is `radar.choose`. */
    customRadius?: Length;
    hiderFix: GeoFix | null;
  }>
  // System only: the next fresh anchor fix after an asserted answer (§4.7).
  | Intent<"CheckAssertedAnswer", {
    questionId: QuestionId;
    hiderFix: GeoFix;
  }>;
// `OutageGrace` (PLAN R15) is a run intent. The play machine composes its
// answer-deadline part from `questionOutageGrace`.

export const QUESTION_INTENT_TYPES: ReadonlySet<string> = new Set<
  QuestionIntent["type"]
>([
  "StartThermometer",
  "CancelThermometer",
  "AskQuestion",
  "SendAnswer",
  "RefreshComputation",
  "ApplyVeto",
  "ApplyRandomize",
  "CheckAssertedAnswer",
]);
