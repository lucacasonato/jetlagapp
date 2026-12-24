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
  readonly onPick: (files: File[], source: EvidenceSource) => void;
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

export type CastCost =
  | { readonly type: "none" }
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
      return cost.result !== null
        ? { valid: true }
        : { valid: false, reason: "game.cast.invalid.dice" };
    case "coin":
      return cost.result !== null
        ? { valid: true }
        : { valid: false, reason: "game.cast.invalid.coin" };
    case "physical": {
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
