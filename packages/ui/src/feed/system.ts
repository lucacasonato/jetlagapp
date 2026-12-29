import type { IconName } from "@jetlag/tokens";
import type { CatchUpCount, RichCardKind, SystemEventKind } from "./feed.ts";

// Catalog keys and glyphs of the system lines and rich cards. Keys are spelled
// out so the message check can see them.

export const SYSTEM_EVENT_KEYS: Readonly<Record<SystemEventKind, string>> = {
  runStarted: "feed.system.runStarted",
  hidingEnded: "feed.system.hidingEnded",
  endGameStarted: "feed.system.endGameStarted",
  paused: "feed.system.paused",
  resumed: "feed.system.resumed",
  found: "feed.system.found",
  cardCount: "feed.system.cardCount",
  playerJoined: "feed.system.playerJoined",
  playerLeft: "feed.system.playerLeft",
  gameDayEnded: "feed.system.gameDayEnded",
  gameDayStarted: "feed.system.gameDayStarted",
  correctionProposed: "feed.system.correctionProposed",
  correctionApplied: "feed.system.correctionApplied",
  disputeOpened: "feed.system.disputeOpened",
};

export const SYSTEM_EVENT_ICONS: Readonly<Record<SystemEventKind, IconName>> = {
  runStarted: "time.clock",
  hidingEnded: "time.hourglass",
  endGameStarted: "ui.warning",
  paused: "time.pause",
  resumed: "feed.play",
  found: "game.eye",
  cardCount: "card.powerup",
  playerJoined: "game.user",
  playerLeft: "game.user",
  gameDayEnded: "time.clock",
  gameDayStarted: "time.clock",
  correctionProposed: "game.flag",
  correctionApplied: "ui.check",
  disputeOpened: "ui.warning",
};

export const CATCH_UP_KEYS: Readonly<Record<CatchUpCount["kind"], string>> = {
  questions: "feed.catchUp.questions",
  curses: "feed.catchUp.curses",
  messages: "feed.catchUp.messages",
  other: "feed.catchUp.other",
};

export const CARD_ICONS: Readonly<Record<RichCardKind, IconName>> = {
  question: "category.radar",
  curse: "card.curse",
  powerup: "card.powerup",
  timeTrap: "card.timeBonus",
  penalty: "ui.warning",
  roll: "card.powerup",
  score: "game.eye",
};

export const CARD_KIND_KEYS: Readonly<Record<RichCardKind, string>> = {
  question: "feed.card.question",
  curse: "feed.card.curse",
  powerup: "feed.card.powerup",
  timeTrap: "feed.card.timeTrap",
  penalty: "feed.card.penalty",
  roll: "feed.card.roll",
  score: "feed.card.score",
};
