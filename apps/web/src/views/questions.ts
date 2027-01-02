// The props the Questions tab views take (V2-17). The questions controller
// builds these from the game's snapshot; the views know nothing of where they
// come from.
import type {
  BasemapSource,
  MapScene,
  MultiPoly,
  QuestionOverlay,
} from "@jetlag/map";
import type { Length, QuestionCategory } from "@jetlag/rules";
import type {
  CardCost,
  CatalogCategory,
  CategoryDefinitionView,
  DeadlineView,
  FeatureView,
  QuestionRef,
  QuestionState,
  TextContent,
  UserText,
} from "@jetlag/ui";

/** Where the asker's own position stands. */
export type LocationView =
  | { readonly kind: "finding" }
  | {
    readonly kind: "fix";
    readonly accuracyM: number;
    /** Good enough to ask from (60 s and 50 m, R11). */
    readonly usable: boolean;
  }
  | { readonly kind: "denied" }
  | { readonly kind: "unavailable" };

/** The map the "This question uses" block reads. */
export type MapState = "loading" | "ready" | "unavailable";

/** One question of the catalog, as a row of its category's list. */
export interface CatalogRow {
  readonly id: string;
  readonly category: QuestionCategory;
  readonly question: QuestionRef;
  /** 1 for the first ask in the run; a repeat costs more. */
  readonly repetition: number;
  /** It cannot be asked now. */
  readonly blocked: boolean;
  /** Why, when the reason is this question's and not the game's. */
  readonly reason: TextContent | undefined;
}

export interface CatalogView {
  readonly categories: readonly CatalogCategory[];
  readonly rows: readonly CatalogRow[];
  /** Nobody can ask now, and why. Said once. */
  readonly gate: TextContent | undefined;
}

/** One question of this run's history. */
export interface HistoryItem {
  readonly id: string;
  readonly state: QuestionState;
  readonly question: QuestionRef;
  readonly askedAt: Temporal.Instant | undefined;
  readonly askedBy: UserText | undefined;
  /** The answer, once the hider has sent it. */
  readonly answer?: TextContent;
  /** How it ended when there is no answer. */
  readonly status?: TextContent;
  /** Waiting for the answer. */
  readonly deadline?: DeadlineView;
}

/** What a question tests, drawn on a crop of the map. */
export interface PreviewView {
  readonly scene: MapScene;
  readonly basemap: BasemapSource | null;
  readonly overlay: QuestionOverlay;
  /** What the picture shows, in words: its text alternative. */
  readonly description: TextContent;
  /** What the answer rules out, hatched. Empty until it is answered. */
  readonly excluded: MultiPoly;
  /**
   * Before asking: one picture per answer, each hatching what that answer
   * would rule out. Empty for one picture.
   */
  readonly outcomes: readonly {
    readonly label: TextContent;
    readonly excluded: MultiPoly;
  }[];
}

/** The question being written: a sheet over the tab. */
export interface DraftView {
  readonly question: QuestionRef;
  /** `start`: the first phase of a thermometer. */
  readonly mode: "ask" | "start";
  readonly state: "draft" | "valid" | "blocked" | "sending";
  readonly incompleteReason: TextContent | undefined;
  readonly blockedReason: TextContent | undefined;
  /** The server refused the last try. */
  readonly notice: TextContent | undefined;
  readonly customDistance:
    | {
      readonly value: number;
      readonly unit: Length["unit"];
      readonly min: number;
      readonly max: number;
      readonly step: number;
    }
    | undefined;
  readonly cost: { readonly cost: CardCost; readonly repetition: number };
  readonly uses:
    | {
      readonly features: readonly FeatureView[];
      readonly total: number;
      readonly definition: CategoryDefinitionView;
    }
    | undefined;
  readonly map: MapState;
  readonly location: LocationView;
  /** Both outcomes around where the seekers stand, once the map is here. */
  readonly preview: PreviewView | undefined;
}

/** A thermometer that was started and is not asked yet (03 §5.4). */
export interface ThermometerView {
  readonly question: QuestionRef;
  readonly target: Length;
  /** Straight line from the start pin, in metres. */
  readonly travelledM: number | undefined;
  readonly targetM: number;
  /** Far enough to finish. */
  readonly farEnough: boolean;
  readonly sending: boolean;
  readonly notice: TextContent | undefined;
  readonly location: LocationView;
}

/** What counts for one question, on this map. */
export interface WhatCountsView {
  readonly question: QuestionRef;
  readonly definition: CategoryDefinitionView | undefined;
  /** For a question the map has no features for. */
  readonly body: TextContent;
}

export type { QuestionCategory };
