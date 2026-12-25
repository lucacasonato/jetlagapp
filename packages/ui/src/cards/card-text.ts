// What a card says to assistive technology, and the glyph of each kind.

import type { IconName } from "@jetlag/tokens";
import type { MessagesContext } from "../context/messages.ts";
import type { MsgRef, TextContent } from "../msg.ts";
import type { CardGlyph, CardKind, CardState, CardView } from "./cards.ts";

export const KIND_ICONS: Readonly<Record<CardKind, IconName>> = {
  time_bonus: "card.timeBonus",
  time_bonus_pct: "card.percent",
  powerup: "card.powerup",
  curse: "card.curse",
  neutral: "card.deck",
};

export const GLYPH_ICONS: Readonly<Record<CardGlyph, IconName>> = {
  veto: "card.veto",
  randomize: "card.randomize",
  duplicate: "card.duplicate",
  move: "card.move",
  draw: "card.draw",
  discardDraw: "card.discardDraw",
};

/** The line icon on the face of a card: its own glyph, or that of its kind. */
export function iconOf(card: CardView): IconName {
  return card.glyph === undefined
    ? KIND_ICONS[card.kind]
    : GLYPH_ICONS[card.glyph];
}

/** The word for a kind, as a reference the messages provider resolves. */
export function kindRef(kind: CardKind): MsgRef {
  switch (kind) {
    case "time_bonus":
      return { key: "game.card.kind.timeBonus" };
    case "time_bonus_pct":
      return { key: "game.card.kind.timeBonusPct" };
    case "powerup":
      return { key: "game.card.kind.powerup" };
    case "curse":
      return { key: "game.card.kind.curse" };
    case "neutral":
      return { key: "game.card.kind.neutral" };
  }
}

/** What a card adds to its visible text for assistive technology: the kind and the state. */
export function extraOf(
  messages: MessagesContext,
  card: CardView | undefined,
  state: CardState,
  extra: {
    readonly reason?: TextContent | undefined;
    readonly copyOf?: TextContent | undefined;
  },
): MsgRef {
  if (card === undefined || state === "deck") {
    return { key: "game.card.summaryBack" };
  }
  return {
    key: "game.card.extra",
    params: {
      kind: messages.resolve(kindRef(card.kind)),
      state,
      reason: extra.reason === undefined ? "" : messages.resolve(extra.reason),
      copyOf: extra.copyOf === undefined ? "" : messages.resolve(extra.copyOf),
    },
  };
}

/**
 * One sentence for a card: name, kind, text and state. A face-down card is
 * named as such and says nothing of what it is.
 */
export function summaryOf(
  messages: MessagesContext,
  card: CardView | undefined,
  state: CardState,
  extra: {
    readonly reason?: TextContent | undefined;
    readonly copyOf?: TextContent | undefined;
  },
): MsgRef {
  if (card === undefined || state === "deck") {
    return { key: "game.card.summaryBack" };
  }
  return {
    key: "game.card.summary",
    params: {
      name: messages.resolve(card.name),
      kind: messages.resolve(kindRef(card.kind)),
      text: messages.resolve(card.text),
      state,
      reason: extra.reason === undefined ? "" : messages.resolve(extra.reason),
      copyOf: extra.copyOf === undefined ? "" : messages.resolve(extra.copyOf),
    },
  };
}
