// What the unlock views draw and what they report (V2-17). The views import
// only this file and `@jetlag/ui`; the controller builds the model.
import type { TextContent } from "@jetlag/ui";

export type UnlockProduct = "base" | "exp1";

export type UnlockStep =
  | "loading"
  /** The state could not be read. `failure` says why. */
  | "failed"
  /** No edition of the product is open for unlocking. */
  | "none"
  | "already"
  | "pick"
  | "challenge"
  | "success";

export type ChallengePhase = "idle" | "verifying" | "wrong" | "lockedOut";

/** What the server issued (05 §6.5). */
export interface ChallengePrompt {
  readonly component: string;
  readonly page: number;
  readonly line: number;
  readonly word: number;
  readonly lineRule: string;
}

export interface EditionChoice {
  readonly id: string;
  /** The language of the edition, as a person reads it. */
  readonly name: TextContent;
  /** The print run, when the edition has a label. */
  readonly detail: TextContent | undefined;
  readonly unlocked: boolean;
}

export interface UnlockModel {
  product: UnlockProduct;
  step: UnlockStep;
  /** `failed`: why. `challenge`: a notice above the question. */
  failure: TextContent | undefined;
  editions: readonly EditionChoice[];
  /** Absent while a block is in force and nothing was issued. */
  challenge: ChallengePrompt | undefined;
  phase: ChallengePhase;
  /** When the cooldown or lockout ends, while `lockedOut`. */
  blockedUntil: Temporal.Instant | undefined;
  skipsRemaining: number | undefined;
  /** A request for a new question is in flight. */
  swapping: boolean;
  /** After the base unlock: the expansion can be unlocked next. */
  offerExpansion: boolean;
}

export interface UnlockActions {
  onSubmit(answer: string): void;
  onNewQuestion(): void;
  onPickEdition(id: string): void;
  onRetry(): void;
  /** Leaves the flow: back to where the person came from. */
  onContinue(): void;
  onExpansion(): void;
  /** Gives up for now, out of a lockout. */
  onLeave(): void;
}
