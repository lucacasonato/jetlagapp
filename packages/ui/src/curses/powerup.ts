// The powerups the play flow knows (01 §5.3, §2.7). What each one asks of the
// hider before it is played decides the steps of the flow.

import type { CardView } from "../cards/cards.ts";
import type { DiscardConstraint } from "../cards/cards.ts";
import type { TextContent } from "../msg.ts";
import type { CurseTimer } from "./curses.ts";

export const POWERUP_EFFECTS = [
  "veto",
  "randomize",
  "draw",
  "discardDraw",
  "duplicate",
  "move",
  "timeTrap",
] as const;
export type PowerupEffect = (typeof POWERUP_EFFECTS)[number];

/** Which effects need the hider to choose cards first. */
export function needsChoice(effect: PowerupEffect): boolean {
  return effect === "discardDraw" || effect === "duplicate" ||
    effect === "timeTrap";
}

export const TITLE_KEYS: Readonly<Record<PowerupEffect, string>> = {
  veto: "game.powerup.title.veto",
  randomize: "game.powerup.title.randomize",
  draw: "game.powerup.title.draw",
  discardDraw: "game.powerup.title.discardDraw",
  duplicate: "game.powerup.title.duplicate",
  move: "game.powerup.title.move",
  timeTrap: "game.powerup.title.timeTrap",
};

export const CONFIRM_KEYS: Readonly<Record<PowerupEffect, string>> = {
  veto: "game.powerup.confirm.veto",
  randomize: "game.powerup.confirm.randomize",
  draw: "game.powerup.confirm.draw",
  discardDraw: "game.powerup.confirm.discardDraw",
  duplicate: "game.powerup.confirm.duplicate",
  move: "game.powerup.confirm.move",
  timeTrap: "game.powerup.confirm.timeTrap",
};

/** The choice step of a powerup that needs one. */
export interface PowerupChoice {
  readonly constraint: DiscardConstraint;
  readonly cards: readonly CardView[];
  readonly ineligible?: Readonly<Record<string, TextContent>> | undefined;
  readonly discardMe?: string | undefined;
}

/** The running Move window, for the part of the flow that follows the play. */
export interface MoveWindowView {
  readonly timer: CurseTimer;
}
