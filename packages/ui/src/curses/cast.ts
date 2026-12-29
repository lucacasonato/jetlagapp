// What the casting wizard shows in each step (04 §5.9.9). The cost step has
// one shape per kind of casting cost in the catalog (01 §5.3). The screens
// build these from the curse's card definition and the run state; the server
// still checks every payment.

import type { CardView, DiscardConstraint } from "../cards/cards.ts";
import { constraintStatus } from "../cards/cards.ts";
import type { SizeName } from "../game/game.ts";
import type { TextContent } from "../msg.ts";
import type { CoinSide, RollSource } from "../dice/dice.ts";
import type { CurseCondition } from "./curses.ts";
import type { EvidenceItem, EvidenceSource } from "./evidence.ts";

/** Discard cards from the hand (`discard_any`, `discard_kind`, `discard_time_minutes`, ...). */
export interface DiscardCost {
  readonly type: "discard";
  readonly constraint: DiscardConstraint;
  /** The hand without the curse being cast. */
  readonly cards: readonly CardView[];
  readonly ineligible?: Readonly<Record<string, TextContent>> | undefined;
  readonly discardMe?: string | undefined;
}

/** Roll a die: by the server or with a physical one. */
export interface DiceCost {
  readonly type: "dice";
  readonly result: number | null;
  readonly source?: RollSource | undefined;
  readonly rolling?: boolean | undefined;
  readonly noEffectOn: readonly number[];
  /**
   * The app rolls the die when the curse is cast, so there is no result to
   * show yet: the step can move on and says so.
   */
  readonly deferred?: boolean | undefined;
  /** Takes back the choice to let the app roll. */
  readonly onReset?: (() => void) | undefined;
  readonly onRoll?: (() => void) | undefined;
  readonly onEnter?: ((face: number) => void) | undefined;
}

/** Do something in the world and show it (`physical`). */
export interface PhysicalCost {
  readonly type: "physical";
  readonly instruction: TextContent;
  /** A timer the cost carries, shown as a note. */
  readonly requirements: readonly CurseCondition[];
  readonly items: readonly EvidenceItem[];
  readonly sources?: readonly EvidenceSource[] | undefined;
  readonly offline?: boolean | undefined;
  /**
   * A cost with a clock (Labyrinth, Bird Guide, Cairn): it starts first, then
   * the evidence is made while the timer runs.
   */
  readonly timer?:
    | {
      readonly label: TextContent;
      readonly duration: Temporal.Duration;
      readonly startedAt: Temporal.Instant | undefined;
      /** The cast follows at once and the cost cannot be given up. */
      readonly immediate: boolean;
      readonly starting?: boolean | undefined;
      readonly onStart: () => void;
    }
    | undefined;
  readonly onPick?:
    | ((files: File[], source: EvidenceSource) => void)
    | undefined;
  /** The shell gets the file; the buttons only ask. */
  readonly onRequest?: ((source: EvidenceSource) => void) | undefined;
  readonly onRemove?: ((id: string) => void) | undefined;
  readonly onRetry?: ((id: string) => void) | undefined;
}

/** A condition of the map or the seekers' positions (`condition`). */
export interface ConditionCost {
  readonly type: "condition";
  readonly condition: CurseCondition;
  /** The server is working it out. */
  readonly checking?: boolean | undefined;
  /** Seeker locations are stale: the hider asserts it. */
  readonly asserting?: boolean | undefined;
  readonly onAssert?: (() => void) | undefined;
}

/** A number the player records (rock count, push-ups, a distance). */
export interface NumberCost {
  readonly type: "number";
  readonly label: TextContent;
  readonly value: number | null;
  readonly min: number;
  readonly max: number;
  readonly onChange: (value: number) => void;
}

/** A coin flip a casting cost asks for. */
export interface CoinCost {
  readonly type: "coin";
  readonly result: CoinSide | null;
  readonly source?: RollSource | undefined;
  readonly flipping?: boolean | undefined;
  readonly onFlip?: (() => void) | undefined;
  readonly onEnter?: ((side: CoinSide) => void) | undefined;
}

/** Costs that ask for nothing now: what the server checks and what it takes. */
export interface NoteCost {
  readonly type: "note";
  readonly lines: readonly TextContent[];
}

export type CastCost =
  | { readonly type: "none" }
  | NoteCost
  | DiscardCost
  | DiceCost
  | PhysicalCost
  | ConditionCost
  | NumberCost
  | CoinCost;

/** One curse the hider could cast, with whether they can. */
export interface CastOption {
  readonly card: CardView;
  readonly castable: { readonly ok: true } | {
    readonly ok: false;
    readonly reason: TextContent;
  };
}

export type CostVerdict =
  | { readonly valid: true }
  | { readonly valid: false; readonly reason: string };

/**
 * Whether the cost step can move on, as a message key for why not. The
 * server judges the payment; this keeps the player from sending one that is
 * plainly incomplete.
 */
export function costVerdict(
  cost: CastCost,
  discarded: readonly string[],
  size: SizeName,
): CostVerdict {
  switch (cost.type) {
    case "none":
    case "note":
      return { valid: true };
    case "discard":
      return constraintStatus(
          cost.cards,
          discarded,
          cost.constraint,
          size,
          cost.discardMe,
        ).satisfied
        ? { valid: true }
        : { valid: false, reason: "game.cast.invalid.discard" };
    case "dice":
      return cost.result !== null || cost.deferred === true
        ? { valid: true }
        : { valid: false, reason: "game.cast.invalid.dice" };
    case "coin":
      return cost.result !== null
        ? { valid: true }
        : { valid: false, reason: "game.cast.invalid.coin" };
    case "physical": {
      if (cost.timer !== undefined && cost.timer.startedAt === undefined) {
        return { valid: false, reason: "game.cast.invalid.start" };
      }
      const pending = cost.items.some((item) =>
        item.upload === "capturing" || item.upload === "uploading" ||
        item.upload === "queued" || item.upload === "failed"
      );
      if (cost.items.length === 0) {
        return { valid: false, reason: "game.cast.invalid.evidence" };
      }
      return pending
        ? { valid: false, reason: "game.cast.invalid.upload" }
        : { valid: true };
    }
    case "condition":
      return cost.condition.status === "pass" ||
          cost.condition.status === "checked"
        ? { valid: true }
        : { valid: false, reason: "game.cast.invalid.condition" };
    case "number":
      return cost.value !== null
        ? { valid: true }
        : { valid: false, reason: "game.cast.invalid.number" };
  }
}
