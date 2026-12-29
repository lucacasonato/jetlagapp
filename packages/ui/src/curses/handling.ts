// View types of handling a cast curse (03 §2.9.7, §5.10): what the seekers can
// do to clear it, and what the hider reviews. The screens build them from the
// run's curse state (RULES-09 to RULES-11); the server decides every action.

import type { EvidenceKind } from "@jetlag/rules";
import type { TextContent } from "../msg.ts";
import type { CurseTimer } from "./curses.ts";

export type { EvidenceKind };

/** A file or a note a curse names: the cost evidence or a claim's. */
export interface EvidenceRef {
  readonly id: string;
  readonly kind: EvidenceKind;
  /** The media id of a photo or a video, or the text itself. */
  readonly ref: string;
  readonly caption?: string | undefined;
}

/** An open claim to clear a curse, for the hider to review. */
export interface ClaimView {
  readonly attemptId: string;
  /** Who made the claim: a membership id. */
  readonly by: string;
  readonly at: Temporal.Instant;
  readonly evidence: readonly EvidenceRef[];
  /** The claim stands by itself when this runs out. */
  readonly autoConfirm: CurseTimer | undefined;
}

/** What the seekers do to clear a curse that blocks (the clear checklist). */
export interface GateHandle {
  readonly requirement: TextContent;
  /** One of these kinds of evidence has to come with the claim. */
  readonly evidence: readonly EvidenceKind[];
  readonly status: "open" | "claimed";
  /** The seekers have to stay for this long first (Mediocre Travel Agent). */
  readonly dwell:
    | {
      readonly duration: Temporal.Duration;
      readonly started: boolean;
      readonly timer: CurseTimer | undefined;
      readonly met: boolean;
    }
    | undefined;
  /** A try was turned down: the next one waits for this. */
  readonly cooldown: CurseTimer | undefined;
  /** The clear is a game the seekers play (Hangman). */
  readonly subgame: "hangman" | undefined;
  /** Why the claim cannot go now, if it cannot. */
  readonly blocked: TextContent | undefined;
}

/** "The seekers' next question has to meet this" (Bridge Troll, Ransom Note). */
export interface ConstraintHandle {
  readonly text: TextContent;
  readonly remaining: number;
  readonly total: number;
  readonly satisfied: boolean;
  readonly evidence: readonly EvidenceKind[];
}

/** A failure that gives the hider time when it is reported (a lemon that fell). */
export interface WatchHandle {
  readonly text: TextContent;
  readonly award: Temporal.Duration;
  /** The failure can be reported now. */
  readonly open: boolean;
  readonly triggers: number;
}

export interface HangmanHandle {
  readonly losses: number;
  readonly limit: number;
  /** The wait after the last allowed loss. The curse clears when it ends. */
  readonly finalWait: CurseTimer | undefined;
}

export interface SpottyHandle {
  /** The category each face of the die disables, in face order. */
  readonly mapping: readonly string[];
  readonly disabled: string | null;
  /** Rolls the seekers owe before they can ask. */
  readonly owed: number;
  /** The mapping can still be changed (before the first roll). */
  readonly editable: boolean;
  readonly faces: number;
}

/** Everything the seekers can do to one live curse. */
export interface Handle {
  readonly gate?: GateHandle | undefined;
  readonly constraint?: ConstraintHandle | undefined;
  readonly watch?: WatchHandle | undefined;
  readonly hangman?: HangmanHandle | undefined;
  readonly spotty?: SpottyHandle | undefined;
  /** Jammed Door: the seekers add doorways, each with its own wait. */
  readonly doorways?: { readonly cooldown: Temporal.Duration } | undefined;
  /** U-Turn: a thing the seekers do once and report. */
  readonly forced?:
    | { readonly text: TextContent; readonly done: boolean }
    | undefined;
}

/** What the actions on one curse are doing. */
export interface HandlingStatus {
  /** Intent types still on their way. */
  readonly pending: readonly string[];
  /** The last one the server turned down, in words. */
  readonly refused: TextContent | undefined;
}

/** The names of the categories a Spotty Memory face can disable. */
export function categoryKey(category: string): string {
  return `question.category.${category}.name`;
}

/** Whether evidence of any kind has to come with a claim. */
export function needsMedia(kinds: readonly EvidenceKind[]): boolean {
  return kinds.some((kind) => kind === "photo" || kind === "video");
}

export type HandlingAction =
  | "claim"
  | "dwell"
  | "satisfy"
  | "watch"
  | "hangmanLost"
  | "doorway"
  | "forced"
  | "mapping"
  | "roll";
