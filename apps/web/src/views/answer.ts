// The props the question page's views take (V2-17). The detail controller
// builds these from the game's snapshot; the views know nothing of where they
// come from. A seeker's page is built from `SeekerQuestion` and can hold no
// hider data: the types of the hider's side are separate.
import type { Length } from "@jetlag/rules";
import type {
  AnswerView,
  QuestionRef,
  QuestionView,
  TextContent,
} from "@jetlag/ui";
import type { LocationView, PreviewView } from "./questions.ts";
import type { RedactorView } from "./redact.ts";

/** The photo the hider picked, before and after it is sent. */
export type PhotoDraftView =
  | { readonly kind: "none" }
  | { readonly kind: "preparing" }
  | {
    readonly kind: "ready";
    /** An address of the re-encoded picture on this device. */
    readonly previewUrl: string;
  }
  | { readonly kind: "failed"; readonly reason: TextContent };

/** The camera slot of a photo question. */
export interface PhotoPanelView {
  readonly draft: PhotoDraftView;
  /** What the picture must show: the question's own rule. */
  readonly requirement: TextContent;
  /** "My photo meets the rules above" is ticked. */
  readonly confirmed: boolean;
  /** The redactor, open on the picture the hider picked. */
  readonly editor: RedactorView | undefined;
}

/** The answer the phone worked out, to review and send. */
export interface ProposalView {
  readonly answer: AnswerView;
  readonly label: TextContent;
  /** How close the position is, in metres. */
  readonly accuracyM: number;
  /** The result is close to the boundary: a better fix may change it. */
  readonly borderline: boolean;
}

/** An answer the hider may give when the position cannot be checked. */
export interface ChoiceView {
  readonly answer: AnswerView;
  readonly label: TextContent;
}

/** What the hider's answer sheet needs. */
export interface AnswerPanelView {
  readonly mode: "computed" | "asserted" | "trickster";
  readonly question: QuestionRef;
  readonly proposal: ProposalView | undefined;
  /** `asserted`: why the answer cannot be checked. */
  readonly reason: "stale" | "missing" | undefined;
  readonly status:
    | "computing"
    | "ready"
    | "submitting"
    | "submitted"
    | "error"
    | "queued";
  readonly trickster:
    | { readonly usesLeft: number; readonly total: number }
    | undefined;
  /** What may be answered without a position, for the asserted way out. */
  readonly choices: readonly ChoiceView[];
  /** Cards in hand that can be played on this question. */
  readonly hand: { readonly veto: number; readonly randomize: number };
  /** Why the server did not take the last try. */
  readonly notice: TextContent | undefined;
  /** The answer in the outbox, in words, while `status` is `queued`. */
  readonly queuedAnswer: TextContent | undefined;
  readonly photo: PhotoPanelView | undefined;
  readonly location: LocationView;
  /** The deadline has passed: no cards for this question. */
  readonly overdue: boolean;
}

/** A photo the hider sent, as both sides see it. */
export type PhotoAnswerView =
  | {
    /** The hider's own device: the picture is going up. */
    readonly kind: "uploading";
    readonly percent: number;
    readonly previewUrl: string | undefined;
  }
  | { readonly kind: "retrying"; readonly previewUrl: string | undefined }
  | {
    /** The server has the answer and not the whole picture yet. */
    readonly kind: "arriving";
    readonly previewSrc?: string | undefined;
  }
  | {
    readonly kind: "ready";
    readonly id: string;
    readonly src: string;
    readonly alt: TextContent;
  }
  | { readonly kind: "unavailable" };

/** The seekers' part of a Randomize: a roll or a distance (01 §4.6). */
export type RandomizeStepView =
  | {
    readonly kind: "roll";
    /** Pool size: the die has this many faces. */
    readonly faces: number;
    readonly sending: boolean;
    readonly notice: TextContent | undefined;
  }
  | {
    readonly kind: "radius";
    readonly distance: {
      readonly value: number;
      readonly unit: Length["unit"];
      readonly min: number;
      readonly max: number;
      readonly step: number;
    };
    readonly sending: boolean;
    readonly notice: TextContent | undefined;
  };

export interface QuestionDetailView {
  readonly viewer: "hider" | "seeker" | "spectator";
  readonly card: QuestionView;
  readonly now: Temporal.Instant;
  /** The hider's panel, while the question is open for an answer. */
  readonly answer: AnswerPanelView | undefined;
  readonly photo: PhotoAnswerView | undefined;
  readonly randomize: RandomizeStepView | undefined;
  /** The hider waits for the seekers' roll or distance. */
  readonly randomizeWaiting: boolean;
  /** The hider's answer arrived: when, and whether it was in time. */
  readonly receipt:
    | { readonly at: Temporal.Instant; readonly late: boolean }
    | undefined;
  /** The question that replaced this one, after a Randomize. */
  readonly replacementId: string | undefined;
  /**
   * The question on the map: where it was asked from and when, and what the
   * answer keeps once there is one. Public geometry only (D6).
   */
  readonly map:
    | (PreviewView & { readonly askedAt: Temporal.Instant })
    | undefined;
}

export type { LocationView };
