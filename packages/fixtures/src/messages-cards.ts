// Message fixtures for the card, curse, dice and pause components (DS-09).
// Same rules as `messages.ts`: stories take text from here only, each entry is
// a message reference, and the texts are in `messages/en/fixture-cards.json`.
// The text of a card, a clear requirement or a casting condition is not here:
// it is the game content, so `cardKeys` and the helpers below give its keys.

import { type CardDef, type EffectSpec } from "@jetlag/rules";
import type { FixtureRef } from "./messages.ts";

const ref = (key: string): FixtureRef => ({ key });

export const cardMessages = {
  action: {
    play: ref("fixture.cards.action.play"),
    details: ref("fixture.cards.action.details"),
    accept: ref("fixture.cards.action.accept"),
    fail: ref("fixture.cards.action.fail"),
    answer: ref("fixture.cards.action.answer"),
    open: ref("fixture.cards.action.open"),
    reset: ref("fixture.cards.action.reset"),
  },
  question: ref("fixture.cards.question"),
  evidenceAlt: ref("fixture.cards.evidenceAlt"),
  evidenceAltCar: ref("fixture.cards.evidenceAltCar"),
  reason: {
    blocking: ref("fixture.cards.reason.blocking"),
    needsCards: ref("fixture.cards.reason.needsCards"),
    endGame: ref("fixture.cards.reason.endGame"),
    notEligible: ref("fixture.cards.reason.notEligible"),
  },
  counterQuestions: ref("fixture.cards.counter.questions"),
  penaltyEgg: ref("fixture.cards.penalty.egg"),
  timer: {
    lasts: ref("fixture.cards.timer.lasts"),
    retry: ref("fixture.cards.timer.retry"),
    dwell: ref("fixture.cards.timer.dwell"),
    confirm: ref("fixture.cards.timer.confirm"),
    finalWait: ref("fixture.cards.timer.finalWait"),
    doorway: ref("fixture.cards.timer.doorway"),
    finish: ref("fixture.cards.timer.finish"),
  },
  requirement: {
    photo: ref("fixture.cards.requirement.photo"),
    water: ref("fixture.cards.requirement.water"),
    stay: ref("fixture.cards.requirement.stay"),
  },
  constraint: ref("fixture.cards.constraint"),
  forced: ref("fixture.cards.forced"),
  watch: ref("fixture.cards.watch"),
  refusedClaim: ref("fixture.cards.refusedClaim"),
  instruction: { stack: ref("fixture.cards.instruction.stack") },
  note: {
    check: ref("fixture.cards.note.check"),
    forfeit: ref("fixture.cards.note.forfeit"),
  },
  parameters: ref("fixture.cards.parameters"),
  placement: ref("fixture.cards.placement"),
  positionLabel: ref("fixture.cards.positionLabel"),
  skip: {
    team: ref("fixture.cards.skip.team"),
    early: ref("fixture.cards.skip.early"),
  },
  map: ref("fixture.cards.map"),
  clock: {
    hiding: ref("fixture.cards.clock.hiding"),
    question: ref("fixture.cards.clock.question"),
  },
  numberLabel: ref("fixture.cards.numberLabel"),
  rollLabel: ref("fixture.cards.rollLabel"),
  coinLabel: ref("fixture.cards.coinLabel"),
  dieLabel: ref("fixture.cards.dieLabel"),
} as const;

function gateOf(effect: EffectSpec | undefined) {
  if (effect === undefined) return undefined;
  if (effect.type === "gate") return effect.clear;
  return undefined;
}

/** The content key of the text that says how a curse is cleared, or `null`. */
export function clearRequirementKey(def: CardDef): string | null {
  for (const effect of def.effects) {
    const clear = gateOf(effect);
    if (clear !== undefined) return `clear.${clear.requirementId}.requirement`;
  }
  return null;
}

/** The content key of the label of a card's first condition cost, or `null`. */
export function costConditionKey(def: CardDef): string | null {
  for (const cost of def.costs) {
    if (cost.type === "condition") return `condition.${cost.id}.label`;
  }
  return null;
}
