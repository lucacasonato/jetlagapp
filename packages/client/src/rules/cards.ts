// Reading cards in a viewer's state (05 §4.5).
//
// A card the viewer may not see is a `CardInstance` whose `defId` is
// `HIDDEN_CARD_DEF`. The catalog has no such card, so `cardDef` answers
// `undefined` for it and code that unwraps that answer throws. Anything on the
// device that reads the cards of a deck goes through here: a hidden card is
// counted and drawn as a back, never looked up.
import {
  type CardDef,
  cardDef,
  type CardInstance,
  type PlayState,
} from "@jetlag/rules";
import { isHiddenCard } from "./redacted.ts";

/** The catalog card behind an instance, or `undefined` for a hidden or unknown one. */
export function knownCardDef(card: CardInstance): CardDef | undefined {
  return isHiddenCard(card) ? undefined : cardDef(card.defId);
}

/** The cards of a pile split into the ones the viewer can read and a count of the rest. */
export interface SplitCards {
  /** Readable cards with their definitions, in pile order. */
  readonly known: readonly { card: CardInstance; def: CardDef }[];
  /** Cards that are shown as backs. Hidden cards and ids the catalog lacks. */
  readonly hidden: number;
}

export function splitCards(cards: readonly CardInstance[]): SplitCards {
  const known: { card: CardInstance; def: CardDef }[] = [];
  let hidden = 0;
  for (const card of cards) {
    const def = knownCardDef(card);
    if (def === undefined) hidden++;
    else known.push({ card, def });
  }
  return { known, hidden };
}

/** True if any pile of any run holds a card the viewer cannot read. */
export function hasHiddenCards(state: PlayState): boolean {
  return state.runs.some(({ deck }) =>
    [
      deck.drawPile,
      deck.hand,
      deck.discardPile,
      deck.removedFromRun,
      deck.castNow,
      deck.inPlay,
      deck.offer?.revealed ?? [],
    ].some((pile) => pile.some(isHiddenCard))
  );
}
