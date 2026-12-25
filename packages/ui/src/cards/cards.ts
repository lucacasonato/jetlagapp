// Shared vocabulary of the card components (04 §5.6, §5.9.5 to §5.9.7). These
// are view types: the screens build them from the server's projection, so a
// seeker's projection simply has no card ids to pass in.

import type { CardKind } from "@jetlag/rules";
import type { TextContent } from "../msg.ts";
import type { SizeName } from "../game/game.ts";

export type { CardKind };

/** A card as the hider sees it. Text comes from the content catalogs. */
export interface CardView {
  /** The card in this run's deck. Hider side only. */
  readonly id: string;
  readonly kind: CardKind;
  readonly name: TextContent;
  /** The effect text, with the catalog values already bound. */
  readonly text: TextContent;
  /** Curses: the printed casting cost. */
  readonly cost?: TextContent | undefined;
  /** Time bonus: the value in each size. */
  readonly bonus?: Readonly<Record<SizeName, Temporal.Duration>> | undefined;
  /** Percentage time bonus. */
  readonly percent?: number | undefined;
  /** Shows the small "EXP" corner tag. */
  readonly expansion?: boolean | undefined;
  /** The line icon of a powerup. A card without one shows the icon of its kind. */
  readonly glyph?: CardGlyph | undefined;
}

export const CARD_GLYPHS = [
  "veto",
  "randomize",
  "duplicate",
  "move",
  "draw",
  "discardDraw",
] as const;
export type CardGlyph = (typeof CARD_GLYPHS)[number];

const GLYPH_OF_DEF: Readonly<Record<string, CardGlyph>> = {
  veto: "veto",
  randomize: "randomize",
  duplicate: "duplicate",
  move: "move",
  draw1_expand1: "draw",
  x_draw2_expand2: "draw",
  discard1_draw2: "discardDraw",
  discard2_draw3: "discardDraw",
  x_discard3_draw4: "discardDraw",
};

/** The glyph of a catalog card, by its definition id, if it has its own. */
export function glyphOfDef(defId: string): CardGlyph | undefined {
  return GLYPH_OF_DEF[defId];
}

export const CARD_STATES = [
  "deck",
  "drawn",
  "selected",
  "inHand",
  "playable",
  "notPlayable",
  "playing",
  "played",
  "discarded",
  "duplicatedAs",
] as const;
export type CardState = (typeof CARD_STATES)[number];

export const CARD_DENSITIES = ["full", "hand", "thumb", "listRow"] as const;
export type CardDensity = (typeof CARD_DENSITIES)[number];

/** Whether a card in the hand can be played now, and if not why. */
export type CardPlayability =
  | { readonly playable: true }
  | { readonly playable: false; readonly reason: TextContent };

export const PLAYABLE: CardPlayability = { playable: true };

/** An action offered on a card. The card draws the button. */
export interface CardAction {
  readonly id: string;
  readonly label: TextContent;
  readonly onPress: () => void;
  readonly variant?: "primary" | "secondary" | "text" | "destructive";
  readonly disabled?: boolean;
  readonly disabledReason?: TextContent | undefined;
}

/** How many cards the hand holds at most. */
export type HandLimit = number | "unlimited";

/** How far over the limit a hand is. */
export function overflowOf(count: number, limit: HandLimit): number {
  return limit === "unlimited" ? 0 : Math.max(0, count - limit);
}

/** The time bonus a card is worth in a size, or `undefined`. */
export function bonusIn(
  card: CardView,
  size: SizeName,
): Temporal.Duration | undefined {
  return card.bonus?.[size];
}

/** Total of the time bonuses in the hand, for a size. */
export function bonusTotal(
  cards: readonly CardView[],
  size: SizeName,
): Temporal.Duration {
  let total = Temporal.Duration.from({ minutes: 0 });
  for (const card of cards) {
    const value = bonusIn(card, size);
    if (value !== undefined) total = total.add(value);
  }
  return total;
}

/** What a discard cost asks for (01 §5.3). */
export type DiscardConstraint =
  | { readonly type: "count"; readonly count: number }
  | { readonly type: "minutes"; readonly atLeast: Temporal.Duration }
  | { readonly type: "hand" };

/** How close a choice is to meeting a discard cost. */
export interface ConstraintStatus {
  readonly satisfied: boolean;
  /** Too many cards for a count. */
  readonly invalid: boolean;
  /** Cards chosen, or minutes chosen for a minutes cost. */
  readonly have: number;
  /** Cards asked for, or minutes asked for. */
  readonly need: number;
}

/**
 * Judges the cards chosen so far against a cost. Presentation only: the
 * server decides. `discardMe` is the id of a Discard Me card: chosen, it pays
 * a discard cost whole.
 */
export function constraintStatus(
  hand: readonly CardView[],
  selected: readonly string[],
  constraint: DiscardConstraint,
  size: SizeName,
  discardMe?: string | undefined,
): ConstraintStatus {
  const chosen = hand.filter((card) => selected.includes(card.id));
  if (
    discardMe !== undefined && constraint.type !== "hand" &&
    selected.includes(discardMe)
  ) {
    const need = constraint.type === "count"
      ? constraint.count
      : Math.ceil(constraint.atLeast.total({ unit: "minutes" }));
    return { satisfied: true, invalid: false, have: need, need };
  }
  switch (constraint.type) {
    case "count":
      return {
        satisfied: chosen.length === constraint.count,
        invalid: chosen.length > constraint.count,
        have: chosen.length,
        need: constraint.count,
      };
    case "minutes": {
      const have = Math.floor(
        bonusTotal(chosen, size).total({ unit: "minutes" }),
      );
      const need = Math.ceil(constraint.atLeast.total({ unit: "minutes" }));
      return { satisfied: have >= need, invalid: false, have, need };
    }
    case "hand":
      return {
        satisfied: chosen.length === hand.length,
        invalid: false,
        have: chosen.length,
        need: hand.length,
      };
  }
}
