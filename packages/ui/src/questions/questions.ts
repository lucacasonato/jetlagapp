import type {
  Length,
  PairedLength,
  QuestionCategory,
  QuestionDefId,
} from "@jetlag/rules";
import type {
  ClockBasis,
  CountdownKind,
  PauseReason,
} from "../time/countdown.ts";
import type { TextContent, UserText } from "../msg.ts";

// Types of the question components (04 §5.6, §5.9). The components are views
// (V2-17): every value arrives in a prop and every action leaves through a
// callback. The rules package owns the question state; a controller turns a
// folded `QuestionRecord` into one of these views.
//
// Privacy (D6): a seeker's view and a hider's view are different types. The
// computation, the true provenance and the Trickster override exist only on
// the hider's side, so a seeker's component cannot be given them.

export const QUESTION_CATEGORIES: readonly QuestionCategory[] = [
  "matching",
  "measuring",
  "radar",
  "thermometer",
  "photo",
  "tentacle",
];

/** A question of the catalog with the numbers it was asked with. */
export interface QuestionRef {
  readonly id: QuestionDefId;
  readonly category: QuestionCategory;
  /** Radar, thermometer and tentacle distance: the printed pair, or a custom length. */
  readonly distance?: PairedLength | Length | undefined;
}

/** What the hider drew and kept, or what a category pays. */
export interface CardCost {
  readonly draw: number;
  readonly keep: number;
}

export type AnswerKind =
  | "yes"
  | "no"
  | "closer"
  | "further"
  | "hotter"
  | "colder"
  | "place"
  | "photo"
  | "not_within_reach"
  | "null"
  | "cannot_answer";

export interface AnswerPhoto {
  readonly id: string;
  readonly src: string;
  readonly alt: TextContent;
}

/** An answer as both sides see it. */
export type AnswerView =
  | {
    readonly kind: Exclude<AnswerKind, "place" | "photo">;
  }
  | { readonly kind: "place"; readonly name: UserText }
  | { readonly kind: "photo"; readonly photos: readonly AnswerPhoto[] };

/**
 * Why an answer was asserted instead of computed. Seekers only learn that the
 * location was unavailable (`unavailable`); the hider also sees whether the
 * fix was stale or missing.
 */
export type AssertedReason = "stale" | "missing" | "unavailable";

/**
 * Provenance as seekers see it (01 §4.8). A Trickster override shows as
 * `computed` (or `human` for a photo): there is no member for it. Nothing
 * about the hider's fix is in it.
 */
export type PublicProvenanceView =
  | { readonly kind: "computed" }
  | { readonly kind: "asserted" }
  | { readonly kind: "human" };

/** How a fix relates to the answer. */
export interface FixView {
  readonly at: Temporal.Instant;
  readonly accuracyM: number;
}

/** A question's deadline as the server states it. */
export interface DeadlineView {
  readonly startedAt: Temporal.Instant;
  readonly deadline: Temporal.Instant;
  readonly pausedAt?: Temporal.Instant | undefined;
  readonly pausedReason?: PauseReason | undefined;
  readonly remainingAtPause?: Temporal.Duration | undefined;
  readonly extendedBy?: Temporal.Duration | undefined;
}

/** A shared pin, such as a thermometer's start or end. */
export interface PinView {
  readonly id: string;
  readonly kind: "start" | "end" | "ask";
  /** Seeker-asserted: the pin was placed by hand, not taken from a fix. */
  readonly manual: boolean;
  readonly at?: Temporal.Instant | undefined;
}

export const QUESTION_STATES = [
  "catalog",
  "draft",
  "queued",
  "pending",
  "answerQueued",
  "answered",
  "vetoed",
  "randomized",
  "overdue",
  "cannotAnswer",
  "notWithinReach",
  "null",
  "blocked",
  "autoVetoed",
] as const;

export type QuestionState = (typeof QUESTION_STATES)[number];

/** Audit mark on an answered question (D5). */
export type AuditMark = "corrected" | "disputed";

/** Everything both sides may see of a question. */
export interface QuestionPublic {
  readonly id: string;
  readonly question: QuestionRef;
  readonly state: QuestionState;
  /** 1 for the first ask in the run. A repeat costs the reward once more per count. */
  readonly repetition: number;
  readonly cost: CardCost;
  readonly askedBy?: UserText | undefined;
  readonly askedAt?: Temporal.Instant | undefined;
  readonly pins?: readonly PinView[] | undefined;
  readonly deadline?: DeadlineView | undefined;
  /** The public answer. Present for the answered states. */
  readonly answer?: AnswerView | undefined;
  readonly provenance?: PublicProvenanceView | undefined;
  /** Set on every question in a Trickster window, whether or not it was a lie. */
  readonly tricksterWindow: boolean;
  readonly mapVersion?: string | undefined;
  readonly audit?: AuditMark | undefined;
  /** The curse behind `blocked` and `autoVetoed`. */
  readonly curse?: TextContent | undefined;
  readonly blockedReason?: TextContent | undefined;
  /** The question that replaced a randomized one. */
  readonly replacementId?: string | undefined;
}

export interface SeekerQuestion extends QuestionPublic {
  readonly viewer: "seeker";
}

/** What only the hider's team knows of a question. */
export interface HiderPrivate {
  /** This answer was sent with Curse of the Trickster. Shown on the hider's side only. */
  readonly tricksterUsed: boolean;
  /** What the answer paid, once the question was answered in time. */
  readonly reward?:
    | { readonly drew: number; readonly kept: number }
    | undefined;
  /** Sentence for the explanation diagram, for assistive technology. */
  readonly explanation?: TextContent | undefined;
  /** The fix the computed answer used, and when the server computed it. */
  readonly basis?: {
    readonly fix: FixView;
    readonly computedAt: Temporal.Instant;
  } | undefined;
  /** Why the answer was asserted, with the age of the last usable fix. */
  readonly asserted?: {
    readonly reason: "stale" | "missing";
    readonly age?: Temporal.Duration | undefined;
  } | undefined;
}

export interface HiderQuestion extends QuestionPublic {
  readonly viewer: "hider";
  readonly private: HiderPrivate;
}

export type QuestionView = SeekerQuestion | HiderQuestion;

/** The hider's proposal from the server's computation (04 §5.9.13). */
export interface ComputedProposal {
  readonly answer: AnswerView;
  readonly mapVersion: string;
  readonly computedAt: Temporal.Instant;
  readonly fix: FixView;
  /** The accuracy circle crosses the decision boundary. Hider-only, never sent to seekers. */
  readonly borderline: boolean;
}

export type LocationState = "fresh" | "stale" | "missing";

/** A feature that counts for a question, as a list shows it. */
export interface FeatureView {
  readonly id: string;
  readonly name: UserText;
  readonly distanceMetres?: number | undefined;
}

/** One category's definition on the pinned map (04 §5.4). */
export interface CategoryDefinitionView {
  readonly id: string;
  readonly category: QuestionCategory;
  /** The question group the definition belongs to, such as "Museum". */
  readonly name: TextContent;
  readonly definition: TextContent;
  readonly count: number;
  readonly includedExamples?: readonly TextContent[] | undefined;
  readonly excludedExamples?: readonly TextContent[] | undefined;
  readonly curatorNote?: UserText | undefined;
  readonly mapVersion: string;
}

/** What the hider's send reports besides the answer. */
export interface SendFlags {
  /** The answer was asserted because the location was stale or missing. */
  readonly asserted?: boolean;
  /** The answer replaces the computed one (Curse of the Trickster). */
  readonly tricksterOverride?: boolean;
}

/** A category tile of the catalog: its cost and how many questions are left. */
export interface CatalogCategory {
  readonly category: QuestionCategory;
  readonly cost: CardCost;
  /** Questions of the category not yet asked in this run. */
  readonly remaining: number;
  readonly total: number;
  readonly state?: "available" | "disabled" | "allAsked";
  /** Why a disabled category cannot be asked (a curse, the game size). */
  readonly disabledReason?: TextContent | undefined;
}

/** A timer on an item of the active strip, from the server's deadline. */
export interface ActiveTimer {
  readonly kind: CountdownKind;
  readonly deadline: Temporal.Instant;
  readonly startedAt?: Temporal.Instant | undefined;
  readonly basis?: ClockBasis | undefined;
  readonly pausedAt?: Temporal.Instant | undefined;
  readonly pausedReason?: PauseReason | undefined;
  readonly remainingAtPause?: Temporal.Duration | undefined;
}

/**
 * One thing that wants attention in the strip under the role banner
 * (04 §5.9.10): the pending question, a curse, the Move timer, a freeze or the
 * time traps. The strip draws what it is given, so a seeker's list holds only
 * what seekers may see.
 */
export interface ActiveItem {
  readonly id: string;
  readonly kind:
    | "question"
    | "noQuestion"
    | "curse"
    | "move"
    | "freeze"
    | "timeTraps"
    /** Requests for a correction that wait for the viewer. */
    | "correction";
  /** The question's category, for its glyph. */
  readonly category?: QuestionCategory | undefined;
  /** Short text: the question, the curse's name. */
  readonly label: TextContent;
  /** A curse that blocks questions or movement: it sorts first among curses. */
  readonly blocking?: boolean | undefined;
  readonly timer?: ActiveTimer | undefined;
  /** No timer: "until cleared". */
  readonly untilCleared?: boolean | undefined;
  /** The viewer's own answer to this item is still in the outbox. */
  readonly notDelivered?: boolean | undefined;
  /** How many, for time traps. */
  readonly count?: number | undefined;
}
