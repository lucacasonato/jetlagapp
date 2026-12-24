// Deck transitions (01 §5.6, §6). Pure: `decideDeck` returns event drafts,
// `evolveDeck` folds an event into the state. The play machine routes the
// deck intents here (`run/cards.ts`).
//
// Offers open one at a time, and only while the hand is legal (§6.2, §6.3).
// A draw whose cards are all kept (`keep: 'all'`, or fewer cards than `keep`)
// has nothing to pick, so it goes straight to the hand.
import { cardDef } from "../catalog/all-cards.ts";
import type { Deadline, EventDraft, Id, Rejection } from "../harness.ts";
import type { Rng } from "../rng.ts";
import { createVisibility } from "../visibility.ts";
import { planReward } from "./rewards.ts";
import {
  type CardId,
  type CardInstance,
  type DeckEvent,
  type DeckEventType,
  type DeckIntent,
  type DeckState,
  deckVisibility,
  type DrawOffer,
  handOverflow,
  type OfferId,
  type PendingDraw,
} from "./state.ts";

const cmp = Temporal.Instant.compare;
const vis = createVisibility<DeckEvent>(deckVisibility);

export type DeckDraft = EventDraft<DeckEvent>;

/** What the deck needs from the game around it. */
export interface DeckEnv {
  runId: Id<"Run">;
  /** The game's seeded RNG (01 §8.4). */
  rng: Rng;
  /** A curse cannot be cast now (curse lock). Empty Mind cannot be kept then. */
  castBlocked(): boolean;
}

export type DeckDecision =
  | { ok: true; events: readonly DeckDraft[] }
  | { ok: false; error: Rejection };

const no = (code: string, params?: Rejection["params"]): DeckDecision => ({
  ok: false,
  error: params === undefined ? { code } : { code, params },
});

export function deckDraft<T extends DeckEventType>(
  runId: Id<"Run">,
  type: T,
  payload: Extract<DeckEvent, { type: T }>["payload"],
): DeckDraft {
  return {
    type,
    runId,
    payload,
    visibility: vis.visibilityOf(type, payload as never),
  } as unknown as DeckDraft;
}

const isCastNow = (card: CardInstance): boolean =>
  cardDef(card.defId)?.play.kind === "immediately_on_keep";

// ---------------------------------------------------------------------------
// Evolve

const without = (
  cards: readonly CardInstance[],
  ids: ReadonlySet<CardId>,
): CardInstance[] => cards.filter((c) => !ids.has(c.id));

export function evolveDeck(state: DeckState, event: DeckEvent): DeckState {
  switch (event.type) {
    case "DeckShuffled":
      return { ...state, drawPile: [...event.payload.order] };

    case "DiscardPileReshuffled":
      return {
        ...state,
        drawPile: [...state.drawPile, ...event.payload.order],
        discardPile: [],
        reshuffles: state.reshuffles + 1,
      };

    case "DrawPileReshuffled":
      return {
        ...state,
        drawPile: [...event.payload.order],
        reshuffles: state.reshuffles + 1,
      };

    case "CardsRemovedFromRun": {
      const ids = new Set(event.payload.cardIds);
      const gone = [...state.drawPile, ...state.discardPile].filter((c) =>
        ids.has(c.id)
      );
      return {
        ...state,
        drawPile: without(state.drawPile, ids),
        discardPile: without(state.discardPile, ids),
        removedFromRun: [...state.removedFromRun, ...gone],
      };
    }

    case "DeckReorderOpened":
      return {
        ...state,
        reorder: {
          curseId: event.payload.curseId,
          count: event.payload.cards.length,
        },
      };

    case "DeckReordered": {
      const order = event.payload.order;
      const top = state.drawPile.slice(0, order.length);
      const byId = new Map(top.map((c) => [c.id, c]));
      // A fold without the draw pile (a client's) only closes the obligation.
      const reordered = top.length === order.length &&
          order.every((id) => byId.has(id))
        ? order.map((id) => byId.get(id)!)
        : top;
      return {
        ...state,
        drawPile: [...reordered, ...state.drawPile.slice(order.length)],
        reorder: null,
      };
    }

    case "DeckSearchOpened":
      return {
        ...state,
        search: {
          curseId: event.payload.curseId,
          picks: event.payload.picks,
        },
      };

    case "DeckSearched": {
      const ids = new Set(event.payload.picked);
      return {
        ...state,
        search: null,
        drawPile: without(state.drawPile, ids),
        hand: [
          ...state.hand,
          ...state.drawPile.filter((c) => ids.has(c.id)),
        ],
      };
    }

    case "RewardPlanned":
      return {
        ...state,
        queue: [...state.queue, ...event.payload.steps],
        modifiers: event.payload.chaliceConsumed
          ? {
            ...state.modifiers,
            chaliceCharges: state.modifiers.chaliceCharges - 1,
          }
          : state.modifiers,
      };

    case "DrawQueued":
      return { ...state, queue: [...state.queue, event.payload.draw] };

    case "DrawOfferCreated": {
      const p = event.payload;
      return {
        ...state,
        drawPile: state.drawPile.slice(p.revealed.length),
        queue: state.queue.slice(1),
        offer: {
          id: p.offerId,
          source: p.source,
          revealed: p.revealed,
          keep: p.keep,
          sequenceIndex: p.sequenceIndex,
          sequenceLength: p.sequenceLength,
          createdAt: event.at,
          pickBy: p.pickBy,
        },
        offerCount: state.offerCount + 1,
      };
    }

    case "DrawOfferResolved": {
      const offer = state.offer;
      if (offer === null) return state;
      const p = event.payload;
      const kept = new Set(p.kept);
      const cast = new Set(p.castNow);
      return {
        ...state,
        offer: null,
        hand: [
          ...state.hand,
          ...p.kept
            .filter((id) => !cast.has(id))
            .map((id) => offer.revealed.find((c) => c.id === id)!),
        ],
        castNow: [
          ...state.castNow,
          ...offer.revealed.filter((c) => cast.has(c.id)),
        ],
        discardPile: [
          ...state.discardPile,
          ...offer.revealed.filter((c) => !kept.has(c.id)),
        ],
      };
    }

    case "CardsDrawnDirect": {
      const p = event.payload;
      const cast = new Set(p.castNow);
      return {
        ...state,
        drawPile: state.drawPile.slice(p.cards.length),
        queue: state.queue.slice(1),
        hand: [...state.hand, ...p.cards.filter((c) => !cast.has(c.id))],
        castNow: [...state.castNow, ...p.cards.filter((c) => cast.has(c.id))],
      };
    }

    case "CardsDiscarded": {
      const ids = new Set(event.payload.cardIds);
      const moved = [...state.hand, ...state.castNow].filter((c) =>
        ids.has(c.id)
      );
      return {
        ...state,
        hand: without(state.hand, ids),
        castNow: without(state.castNow, ids),
        discardPile: event.payload.to === "discard"
          ? [...state.discardPile, ...moved]
          : state.discardPile,
        removedFromRun: event.payload.to === "removed"
          ? [...state.removedFromRun, ...moved]
          : state.removedFromRun,
        inPlay: event.payload.to === "in_play"
          ? [...state.inPlay, ...moved]
          : state.inPlay,
      };
    }

    case "HandLimitChanged":
      return {
        ...state,
        limitBonus: state.limitBonus + event.payload.delta,
        unlimited: state.unlimited || event.payload.unlimited,
      };

    case "RewardModifierChanged": {
      const p = event.payload;
      switch (p.modifier) {
        case "no_more_draws":
          // The rest of a multi-step reward draws nothing (E-21).
          return {
            ...state,
            queue: [],
            modifiers: { ...state.modifiers, noMoreDraws: true },
          };
        case "divine_blessing":
          return {
            ...state,
            modifiers: { ...state.modifiers, divineBlessing: true },
          };
        case "chalice":
          return {
            ...state,
            modifiers: {
              ...state.modifiers,
              chaliceCharges: state.modifiers.chaliceCharges + p.charges,
            },
          };
      }
      return state;
    }

    case "PickWindowExtended": {
      const offer = state.offer;
      const { from, to, extendBy } = event.payload;
      if (
        offer === null || offer.pickBy === null ||
        cmp(offer.pickBy, from) < 0 || cmp(offer.pickBy, to) > 0
      ) {
        return state;
      }
      return {
        ...state,
        offer: { ...offer, pickBy: offer.pickBy.add(extendBy) },
      };
    }
  }
}

// ---------------------------------------------------------------------------
// Decide

/** Drafts so far and the state after them. */
class Acc {
  state: DeckState;
  readonly drafts: DeckDraft[] = [];
  readonly now: Temporal.Instant;
  readonly env: DeckEnv;

  constructor(state: DeckState, now: Temporal.Instant, env: DeckEnv) {
    this.state = state;
    this.now = now;
    this.env = env;
  }

  push<T extends DeckEventType>(
    type: T,
    payload: Extract<DeckEvent, { type: T }>["payload"],
  ): void {
    const draft = deckDraft(this.env.runId, type, payload as never);
    this.drafts.push(draft);
    this.state = evolveDeck(this.state, {
      ...draft,
      seq: 0,
      gameId: "" as Id<"Game">,
      at: this.now,
      actor: "system",
    } as unknown as DeckEvent);
  }
}

/** The top `n` cards, reshuffling the discard pile when the deck runs short. */
function reveal(acc: Acc, n: number): readonly CardInstance[] {
  const s = acc.state;
  if (s.drawPile.length < n && s.discardPile.length > 0) {
    const stream = acc.env.rng.stream(
      `reshuffle/${acc.env.runId}`,
      s.reshuffles,
    );
    acc.push("DiscardPileReshuffled", { order: stream.shuffle(s.discardPile) });
  }
  return acc.state.drawPile.slice(0, n);
}

/** Shuffles the draw pile again, on the run's reshuffle stream. */
function reshuffleDrawPile(acc: Acc, cause: string): void {
  const s = acc.state;
  const stream = acc.env.rng.stream(`reshuffle/${acc.env.runId}`, s.reshuffles);
  acc.push("DrawPileReshuffled", { order: stream.shuffle(s.drawPile), cause });
}

/** The numeric part of a card id: set before any shuffle. */
const cardNumber = (card: CardInstance): number =>
  Number(card.id.slice(card.id.lastIndexOf("-") + 1));

/**
 * Opens the next draw while nothing blocks it (§6.2, §6.3). While a card that
 * is cast on keeping (Empty Mind) waits to be cast, the later steps of a
 * reward wait too: its cost ends the rest of the reward, which must then draw
 * nothing (E-21).
 */
function advance(acc: Acc): void {
  for (;;) {
    const s = acc.state;
    const next: PendingDraw | undefined = s.queue[0];
    if (
      next === undefined || s.offer !== null || s.reorder !== null ||
      (s.castNow.length > 0 && next.sequenceIndex > 1) || handOverflow(s) > 0
    ) return;
    const cards = reveal(acc, next.draw);
    const keep = next.keep === "all"
      ? cards.length
      : Math.min(next.keep, cards.length);
    if (cards.length <= keep) {
      const castNow = cards.filter(isCastNow).map((c) => c.id);
      acc.push("CardsDrawnDirect", {
        source: next.source,
        cards,
        castNow,
        handSize: s.hand.length + cards.length - castNow.length,
        sequenceIndex: next.sequenceIndex,
        sequenceLength: next.sequenceLength,
      });
    } else {
      acc.push("DrawOfferCreated", {
        offerId: `offer-${s.offerCount + 1}` as OfferId,
        source: next.source,
        revealed: cards,
        keep,
        sequenceIndex: next.sequenceIndex,
        sequenceLength: next.sequenceLength,
        pickBy: next.pickWindow === null ? null : acc.now.add(next.pickWindow),
      });
    }
  }
}

function resolve(
  acc: Acc,
  offer: DrawOffer,
  kept: readonly CardId[],
  auto: boolean,
): void {
  const keptSet = new Set(kept);
  const castNow = offer.revealed
    .filter((c) => keptSet.has(c.id) && isCastNow(c))
    .map((c) => c.id);
  acc.push("DrawOfferResolved", {
    offerId: offer.id,
    kept,
    discarded: offer.revealed.filter((c) => !keptSet.has(c.id)).map((c) =>
      c.id
    ),
    castNow,
    handSize: acc.state.hand.length + kept.length - castNow.length,
    auto,
  });
  advance(acc);
}

export function decideDeck(
  state: DeckState,
  intent: DeckIntent,
  now: Temporal.Instant,
  env: DeckEnv,
): DeckDecision {
  const acc = new Acc(state, now, env);
  switch (intent.type) {
    case "EarnReward": {
      if (
        !Number.isInteger(intent.payload.repetition) ||
        intent.payload.repetition < 1
      ) {
        return no("error.invalid_repetition");
      }
      const plan = planReward(intent.payload, state.modifiers);
      acc.push("RewardPlanned", {
        questionId: intent.payload.questionId,
        steps: plan.steps,
        skipped: plan.skipped,
        chaliceConsumed: plan.chaliceConsumed,
      });
      advance(acc);
      break;
    }

    case "GrantDraw": {
      const { draw, keep } = intent.payload;
      if (!Number.isInteger(draw) || draw < 1) return no("error.invalid_draw");
      if (keep !== "all" && (!Number.isInteger(keep) || keep < 1)) {
        return no("error.invalid_draw");
      }
      acc.push("DrawQueued", {
        draw: {
          source: intent.payload.source,
          draw,
          keep,
          sequenceIndex: 1,
          sequenceLength: 1,
          pickWindow: intent.payload.pickWindow ?? null,
        },
      });
      advance(acc);
      break;
    }

    case "SetRewardModifier": {
      const p = intent.payload;
      if (
        p.modifier === "chalice" &&
        (!Number.isInteger(p.charges) || p.charges < 1)
      ) {
        return no("error.invalid_modifier");
      }
      acc.push("RewardModifierChanged", p);
      break;
    }

    case "ChangeHandLimit": {
      const { delta = 0, unlimited = false, cause } = intent.payload;
      if (!Number.isInteger(delta) || delta < 0) {
        return no("error.invalid_hand_limit");
      }
      acc.push("HandLimitChanged", { delta, unlimited, cause });
      advance(acc);
      break;
    }

    case "OutageGrace": {
      const { from, to } = intent.payload;
      const by = state.offer?.pickBy ?? null;
      if (by !== null && cmp(by, from) >= 0 && cmp(by, to) <= 0) {
        acc.push("PickWindowExtended", {
          from,
          to,
          extendBy: from.until(to),
        });
      }
      break;
    }

    case "RemoveFromDeck": {
      const defs = new Set<string>(intent.payload.defIds);
      const gone = [...state.drawPile, ...state.discardPile].filter((c) =>
        defs.has(c.defId)
      );
      if (gone.length > 0) {
        acc.push("CardsRemovedFromRun", {
          cardIds: gone.map((c) => c.id),
          cause: intent.payload.cause,
          count: gone.length,
        });
      }
      reshuffleDrawPile(acc, intent.payload.cause);
      break;
    }

    case "OpenReorder": {
      if (state.reorder !== null) return no("error.reorder_open");
      const cards = state.drawPile.slice(0, intent.payload.count);
      if (cards.length > 0) {
        acc.push("DeckReorderOpened", {
          curseId: intent.payload.curseId,
          cards,
        });
      }
      break;
    }

    case "OpenSearch": {
      if (state.search !== null) return no("error.search_open");
      const cards = state.drawPile.filter((c) => !isCastNow(c))
        .sort((a, b) => cardNumber(a) - cardNumber(b));
      const picks = Math.min(intent.payload.picks, cards.length);
      if (picks > 0) {
        acc.push("DeckSearchOpened", {
          curseId: intent.payload.curseId,
          picks,
          cards,
        });
      }
      break;
    }

    case "LapseSearch": {
      const search = state.search;
      if (search === null) break;
      acc.push("DeckSearched", {
        curseId: search.curseId,
        picked: [],
        lapsed: true,
        handSize: state.hand.length,
      });
      reshuffleDrawPile(acc, "empty_mind");
      break;
    }

    case "ReorderTop": {
      const open = state.reorder;
      if (open === null) return no("error.no_reorder_open");
      const order = intent.payload.order;
      const top = new Set(state.drawPile.slice(0, open.count).map((c) => c.id));
      if (
        order.length !== open.count || new Set(order).size !== order.length ||
        !order.every((id) => top.has(id))
      ) {
        return no("error.reorder_invalid");
      }
      acc.push("DeckReordered", { curseId: open.curseId, order });
      advance(acc);
      break;
    }

    case "SearchPick": {
      const open = state.search;
      if (open === null) return no("error.no_search_open");
      const ids = intent.payload.cardIds;
      if (ids.length !== open.picks || new Set(ids).size !== ids.length) {
        return no("error.search_count", { expected: open.picks });
      }
      const eligible = new Set(
        state.drawPile.filter((c) => !isCastNow(c)).map((c) => c.id),
      );
      if (!ids.every((id) => eligible.has(id))) {
        return no("error.search_invalid_card");
      }
      acc.push("DeckSearched", {
        curseId: open.curseId,
        picked: ids,
        lapsed: false,
        handSize: state.hand.length + ids.length,
      });
      reshuffleDrawPile(acc, "empty_mind");
      advance(acc);
      break;
    }

    case "ResolveDrawOffer": {
      const offer = state.offer;
      if (offer === null) return no("error.no_open_offer");
      if (offer.id !== intent.payload.offerId) {
        return no("error.offer_mismatch");
      }
      const kept = intent.payload.keep;
      if (new Set(kept).size !== kept.length) {
        return no("error.keep_invalid_card");
      }
      const picked: CardInstance[] = [];
      for (const id of kept) {
        const card = offer.revealed.find((c) => c.id === id);
        if (card === undefined) return no("error.keep_invalid_card");
        picked.push(card);
      }
      const expected = Math.min(offer.keep, offer.revealed.length);
      if (kept.length !== expected) {
        return no("error.keep_count", { expected });
      }
      if (picked.some(isCastNow) && env.castBlocked()) {
        return no("error.cast_blocked_by_lock");
      }
      resolve(acc, offer, kept, false);
      break;
    }

    case "DiscardCards": {
      const ids = intent.payload.cardIds;
      if (ids.length === 0 || new Set(ids).size !== ids.length) {
        return no("error.discard_invalid");
      }
      const held = (id: CardId) =>
        state.hand.some((c) => c.id === id) ||
        state.castNow.some((c) => c.id === id);
      if (ids.some((id) => !held(id))) return no("error.card_not_in_hand");
      acc.push("CardsDiscarded", {
        cardIds: ids,
        reason: intent.payload.reason ??
          (handOverflow(state) > 0 ? "overflow" : "voluntary"),
        to: intent.payload.to ?? "discard",
        handSize: state.hand.filter((c) => !ids.includes(c.id)).length,
      });
      advance(acc);
      break;
    }
  }
  return { ok: true, events: acc.drafts };
}

/**
 * A pick window that ran out: the server keeps the first `keep` cards that
 * are not cast at once (Default).
 */
export function decideDeckTick(
  state: DeckState,
  at: Temporal.Instant,
  now: Temporal.Instant,
  env: DeckEnv,
): readonly DeckDraft[] {
  const offer = state.offer;
  if (offer === null || offer.pickBy === null || cmp(offer.pickBy, at) > 0) {
    return [];
  }
  const acc = new Acc(state, now, env);
  const kept = offer.revealed.filter((c) => !isCastNow(c)).slice(0, offer.keep)
    .map((c) => c.id);
  resolve(acc, offer, kept, true);
  return acc.drafts;
}

/**
 * The hider ran out of time in settlement: the server resolves what is open
 * (01 §7.2). An open offer keeps its first `keep` cards that are not cast at
 * once. An over-limit hand drops its least valuable cards: time bonuses stay
 * first, the highest value first (`valueOf` is `null` for any other card);
 * the rest go in hand order, latest first. Repeats while a queued draw opens
 * a new offer. The drafts are marked `actor: "system"` for the audit.
 */
export function settleDeck(
  state: DeckState,
  now: Temporal.Instant,
  env: DeckEnv,
  valueOf: (card: CardInstance) => Temporal.Duration | null,
): { drafts: readonly DeckDraft[]; state: DeckState } {
  const acc = new Acc(state, now, env);
  for (let i = 0; i < 100; i++) {
    const offer = acc.state.offer;
    if (offer !== null) {
      const kept = offer.revealed.filter((c) => !isCastNow(c))
        .slice(0, offer.keep).map((c) => c.id);
      resolve(acc, offer, kept, true);
      continue;
    }
    const excess = handOverflow(acc.state);
    if (excess === 0) break;
    const hand = acc.state.hand;
    const rank = hand.map((card, index) => ({
      card,
      index,
      value: valueOf(card),
    })).sort((a, b) => {
      if ((a.value === null) !== (b.value === null)) {
        return a.value === null ? 1 : -1;
      }
      if (a.value !== null && b.value !== null) {
        const c = Temporal.Duration.compare(b.value, a.value);
        if (c !== 0) return c;
      }
      return a.index - b.index;
    });
    // `rank` lists the best first, so the worst are at the end.
    const out = rank.slice(rank.length - excess).map((r) => r.card.id);
    acc.push("CardsDiscarded", {
      cardIds: out,
      reason: "overflow",
      to: "discard",
      handSize: hand.length - out.length,
    });
    advance(acc);
  }
  return {
    drafts: acc.drafts.map((d) => ({ ...d, actor: "system" }) as DeckDraft),
    state: acc.state,
  };
}

export function deckDeadline(state: DeckState): Deadline | undefined {
  return state.offer?.pickBy == null
    ? undefined
    : { at: state.offer.pickBy, kind: "draw_pick" };
}
