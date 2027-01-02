// What the hider's hand shows (03 §5.7, §5.8), derived from the run's deck.
// Pure: a run goes in, plain view data comes out. Only the hider team's state
// has a readable deck, so a seeker's model has no hand at all (01 §9). The
// server decides what can be played; this says what the screen offers and why
// it does not, so the reason is read before the tap and not after a refusal.
import { splitCards } from "@jetlag/client";
import {
  activeRun,
  type CardDef,
  type CardInstance,
  handLimit,
  handOverflow,
  openQuestion,
  type RunRecord,
  type Size,
  stationObligation,
} from "@jetlag/rules";
import type {
  CardPlayability,
  CardView,
  HandLimit,
  PowerupChoice,
  PowerupEffect,
} from "@jetlag/ui";
import type { PlayState } from "@jetlag/rules";
import type { MsgRef } from "@jetlag/i18n";
import { ref } from "../screens.ts";
import { deriveCast } from "./curse-model.ts";
import {
  cardArgs,
  cardViewOf,
  discardFirstOf,
  moveWindowOf,
  powerupEffectOf,
} from "./cards.ts";

/** One draw offer, as the picker shows it. */
export interface OfferView {
  readonly id: string;
  readonly drawn: readonly CardView[];
  readonly keep: number;
  /** Everything drawn is kept: the picker only reveals it. */
  readonly mode: "normal" | "keepAll";
  /** "Round 2 of 3" of a repeated reward. */
  readonly round?: { readonly index: number; readonly total: number };
  readonly pickBy?: Temporal.Instant;
  /** Cards in the hand before the keep. */
  readonly handCount: number;
}

/** What a played powerup asks for after the choice, for a copy of it. */
export interface CopyPlan {
  readonly effect: PowerupEffect;
  readonly choice?: PowerupChoice;
  readonly moveWindow?: Temporal.Duration;
}

/** Everything the play sheet needs for one card in the hand. */
export interface PlayPlan {
  readonly cardId: string;
  readonly effect: PowerupEffect;
  readonly card: CardView;
  /** Move discards all of it. For the other powerups, the rest of the hand. */
  readonly hand: readonly CardView[];
  readonly choice?: PowerupChoice;
  readonly moveWindow?: Temporal.Duration;
  /** Duplicate: what each card that can be copied needs next. */
  readonly copies?: Readonly<Record<string, CopyPlan>>;
}

export interface HandView {
  readonly cards: readonly CardView[];
  readonly limit: HandLimit;
  /** Cards above the limit: play or discard them (G10). */
  readonly overflow: number;
  readonly discarded: number;
  readonly offer?: OfferView | undefined;
  /** For cards the hider can tell something about. */
  readonly playability: Readonly<Record<string, CardPlayability>>;
  readonly plans: Readonly<Record<string, PlayPlan>>;
  /** The rule's clarification of a card, where the card has one. */
  readonly clarifications: Readonly<Record<string, MsgRef>>;
  /**
   * The Veto and Randomize cards that can be played now, from the page of the
   * question that waits (SCR-11). Tapping Play there goes to that page.
   */
  readonly answerCards: readonly string[];
  /** The question that waits for the hider's answer. */
  readonly pendingQuestionId: string | undefined;
  /** Kept cards that are cast at once (Empty Mind). They wait to be cast. */
  readonly castNow: readonly CardView[];
}

export interface HandContext {
  readonly size: Size;
  /** The game clock, from the shell's model. */
  readonly clock: "active" | "paused" | "resting" | null;
}

const no = (key: string, params?: MsgRef["params"]): CardPlayability => ({
  playable: false,
  reason: ref(key, params),
});

const YES: CardPlayability = { playable: true };

interface Known {
  readonly instance: CardInstance;
  readonly def: CardDef;
  readonly view: CardView;
}

function known(cards: readonly CardInstance[], size: Size): Known[] {
  const out: Known[] = [];
  for (const { card, def } of splitCards(cards).known) {
    const view = cardViewOf(card, size);
    if (view !== undefined) out.push({ instance: card, def, view });
  }
  return out;
}

/** Why a card cannot be copied, or `undefined` if it can. */
function copyBlock(
  target: Known,
  ctx: HandContext,
  run: RunRecord,
  others: number,
): MsgRef | undefined {
  const effect = powerupEffectOf(target.def);
  switch (target.def.kind) {
    case "time_bonus":
    case "time_bonus_pct":
      return ref("game.hand.reason.copyBonus");
    case "curse":
      // TODO(SCR-13): copy a curse by its cast flow.
      return ref("game.hand.reason.copyCurse");
    case "neutral":
      return ref("game.hand.reason.copyNothing");
    default:
      break;
  }
  if (effect === "veto" || effect === "randomize") {
    // TODO(SCR-10): copies of Veto and Randomize are played from the answer sheet.
    return ref("game.hand.reason.copyAnswer");
  }
  if (effect === "draw" || effect === "discardDraw") {
    if (run.deck.modifiers.noMoreDraws) {
      return ref("game.hand.reason.noMoreDraws");
    }
    const need = discardFirstOf(target.def);
    return others < need
      ? ref("game.hand.reason.needCards", { count: need })
      : undefined;
  }
  if (effect === "move") {
    const block = moveBlock(run, ctx);
    return block === undefined ? undefined : block;
  }
  if (effect === "timeTrap") return undefined;
  return ref("game.hand.reason.copyExpansion");
}

function moveBlock(run: RunRecord, ctx: HandContext): MsgRef | undefined {
  if (run.endGame !== null) return ref("game.hand.reason.moveEndGame");
  if (run.move !== null) return ref("game.hand.reason.moveOpen");
  if (stationObligation(run)) return ref("game.hand.reason.moveStation");
  void ctx;
  return undefined;
}

/**
 * The hand of the viewer's run, or `undefined` when the run has no readable
 * deck. A seeker's state has only hidden cards, which are never shown.
 */
export function deriveHand(
  state: PlayState,
  ctx: HandContext,
): HandView | undefined {
  const run = activeRun(state);
  if (run === undefined) return undefined;
  const deck = run.deck;
  const hand = known(deck.hand, ctx.size);
  const cards = hand.map((c) => c.view);
  const limit: HandLimit = handLimit(deck);
  const offer = deck.offer === null
    ? undefined
    : offerOf(run, hand.length, ctx);
  const playability: Record<string, CardPlayability> = {};
  const plans: Record<string, PlayPlan> = {};
  const clarifications: Record<string, MsgRef> = {};
  const answerCards: string[] = [];
  const waiting = openQuestion(run);
  const castOptions = deriveCast(state, ctx);

  const blocked: MsgRef | undefined = run.phase !== "seeking"
    ? ref("game.hand.reason.notSeeking")
    : ctx.clock !== "active"
    ? ref("game.hand.reason.paused")
    : undefined;

  for (const entry of hand) {
    const { def, view } = entry;
    if (def.hasClarification) {
      clarifications[view.id] = ref(
        `card.${def.id}.clarification`,
        cardArgs(def, ctx.size) as MsgRef["params"],
      );
    }
    if (def.kind === "time_bonus" || def.kind === "time_bonus_pct") {
      playability[view.id] = no("game.hand.reason.timeBonus");
      continue;
    }
    if (def.kind === "curse") {
      // Cast from its card or from the status sheet: the cast flow says why not.
      const castable = castOptions?.options.find((o) => o.card.id === view.id)
        ?.castable;
      playability[view.id] = castable === undefined || castable.ok
        ? YES
        : { playable: false, reason: castable.reason };
      continue;
    }
    if (def.kind === "neutral") {
      playability[view.id] = no("game.hand.reason.nothing");
      continue;
    }
    const effect = powerupEffectOf(def);
    if (effect === undefined) {
      playability[view.id] = no("game.hand.reason.nothing");
      continue;
    }
    if (effect === "veto" || effect === "randomize") {
      // Played from the page of the question, where the answer is.
      if (
        waiting !== undefined && blocked === undefined &&
        run.randomizePending === null
      ) {
        answerCards.push(view.id);
        playability[view.id] = YES;
      } else {
        playability[view.id] = no("game.hand.reason.answerSheet");
      }
      continue;
    }
    if (blocked !== undefined) {
      playability[view.id] = { playable: false, reason: blocked };
      continue;
    }
    const others = hand.filter((c) => c.instance.id !== entry.instance.id);
    const rest = others.map((c) => c.view);
    if (effect === "timeTrap") {
      // The station is chosen in the play sheet, from the map's list.
      plans[view.id] = { cardId: view.id, effect, card: view, hand: rest };
      playability[view.id] = YES;
      continue;
    }
    if (effect === "move") {
      const block = moveBlock(run, ctx);
      if (block !== undefined) {
        playability[view.id] = { playable: false, reason: block };
        continue;
      }
      const moveWindow = moveWindowOf(def, ctx.size);
      plans[view.id] = {
        cardId: view.id,
        effect,
        card: view,
        hand: cards,
        ...(moveWindow === undefined ? {} : { moveWindow }),
      };
      playability[view.id] = YES;
      continue;
    }
    if (effect === "draw" || effect === "discardDraw") {
      if (deck.modifiers.noMoreDraws) {
        playability[view.id] = no("game.hand.reason.noMoreDraws");
        continue;
      }
      const need = discardFirstOf(def);
      if (rest.length < need) {
        playability[view.id] = no("game.hand.reason.needCards", {
          count: need,
        });
        continue;
      }
      plans[view.id] = {
        cardId: view.id,
        effect,
        card: view,
        hand: rest,
        ...(need > 0
          ? {
            choice: { constraint: { type: "count", count: need }, cards: rest },
          }
          : {}),
      };
      playability[view.id] = YES;
      continue;
    }
    if (effect === "duplicate") {
      const ineligible: Record<string, MsgRef> = {};
      const copies: Record<string, CopyPlan> = {};
      for (const target of others) {
        const block = copyBlock(
          target,
          ctx,
          run,
          others.length - 1,
        );
        if (block !== undefined) {
          ineligible[target.view.id] = block;
          continue;
        }
        const targetEffect = powerupEffectOf(target.def)!;
        const need = discardFirstOf(target.def);
        const spare = others.filter((c) => c !== target).map((c) => c.view);
        const moveWindow = moveWindowOf(target.def, ctx.size);
        copies[target.view.id] = {
          effect: targetEffect,
          ...(need > 0
            ? {
              choice: {
                constraint: { type: "count" as const, count: need },
                cards: spare,
              },
            }
            : {}),
          ...(moveWindow === undefined ? {} : { moveWindow }),
        };
      }
      if (Object.keys(copies).length === 0) {
        playability[view.id] = no("game.hand.reason.noCopy");
        continue;
      }
      plans[view.id] = {
        cardId: view.id,
        effect,
        card: view,
        hand: rest,
        choice: {
          constraint: { type: "count", count: 1 },
          cards: rest,
          ineligible,
        },
        copies,
      };
      playability[view.id] = YES;
    }
  }

  return {
    cards,
    limit,
    overflow: handOverflow(deck),
    discarded: deck.discardPile.length,
    offer,
    playability,
    plans,
    clarifications,
    answerCards,
    pendingQuestionId: waiting?.id,
    castNow: known(deck.castNow, ctx.size).map((c) => c.view),
  };
}

function offerOf(
  run: RunRecord,
  handCount: number,
  ctx: HandContext,
): OfferView | undefined {
  const offer = run.deck.offer;
  if (offer === null) return undefined;
  const drawn = known(offer.revealed, ctx.size).map((c) => c.view);
  return {
    id: offer.id,
    drawn,
    keep: offer.keep,
    mode: offer.keep >= drawn.length ? "keepAll" : "normal",
    ...(offer.sequenceLength > 1
      ? {
        round: { index: offer.sequenceIndex, total: offer.sequenceLength },
      }
      : {}),
    ...(offer.pickBy === null ? {} : { pickBy: offer.pickBy }),
    handCount,
  };
}
