// Deck, hand and draw-offer state, events and intents (01 §1.5, §2.2, §6).
//
// One `DeckState` per run. It starts with a freshly shuffled deck and an empty
// hand (01 §6.1). The pure transitions are in `machine.ts`, reward planning in
// `rewards.ts`. The run machine glues both into the play machine
// (`run/cards.ts`).
//
// Hand contents, draw offers and deck order are hider-only (01 §9). Seekers
// get the hand size on the events that change it, nothing else. Whether they
// may see even that is a room setting (default off); the gateway applies it.
import { BASE_HAND_LIMIT } from "../constants.ts";
import type { CardDefId } from "../catalog/card-schema.ts";
import type { DomainEvent, Id, Intent } from "../harness.ts";
import { defineVisibility, pick } from "../visibility.ts";
import type { RewardInput } from "./rewards.ts";

export type CardId = Id<"Card">;
export type OfferId = Id<"DrawOffer">;

/** A card in a run's deck. The id is stable for the run. */
export interface CardInstance {
  id: CardId;
  defId: CardDefId;
}

/** Why a draw happens (01 §1.5). */
export type DrawSource =
  | {
    kind: "question";
    questionId: Id<"Question">;
    /** 1-based, within the repeat-ask cost (01 §4.5). */
    repetition: number;
    /** 1-based, within a Soothsayer x3 reward. */
    multiplierStep: number;
  }
  | { kind: "powerup"; cardId: CardId }
  | { kind: "gilded_inquiry"; curseId: Id<"CurseInstance"> }
  | { kind: "sniper_fail"; curseId: Id<"CurseInstance"> };

export type GrantedDrawSource = Exclude<DrawSource, { kind: "question" }>;

/** A draw that waits for its turn. `keep: 'all'` is draw-and-keep. */
export interface PendingDraw {
  source: DrawSource;
  draw: number;
  keep: number | "all";
  /** Position within a multi-step reward, 1-based. */
  sequenceIndex: number;
  sequenceLength: number;
  /** Time the hider has to pick, or `null` for no limit (01 §6.3). */
  pickWindow: Temporal.Duration | null;
}

export interface DrawOffer {
  id: OfferId;
  source: DrawSource;
  revealed: readonly CardInstance[];
  /** How many of `revealed` the hider keeps. */
  keep: number;
  sequenceIndex: number;
  sequenceLength: number;
  createdAt: Temporal.Instant;
  /** Outage grace extends it (PLAN R15). `null`: no limit. */
  pickBy: Temporal.Instant | null;
}

/** Run-long switches that change what a question reward is (01 §6.4). */
export interface RewardModifiers {
  /** Empty Mind cost. */
  noMoreDraws: boolean;
  /** Overflowing Chalice: question rewards that still get +1 draw. */
  chaliceCharges: number;
  /** Divine Blessing: keep everything drawn. */
  divineBlessing: boolean;
}

/** Prophet: the hider has seen the top cards and owes their new order. */
export interface PendingReorder {
  curseId: Id<"CurseInstance">;
  /** Cards to reorder (fewer if the pile is smaller). */
  count: number;
}

/** Empty Mind: the hider has seen the draw pile and owes the picks. */
export interface PendingSearch {
  curseId: Id<"CurseInstance">;
  /** Cards to pick (fewer if the pile is smaller). */
  picks: number;
}

export interface DeckState {
  /** Top is index 0. Order is server-only. */
  drawPile: readonly CardInstance[];
  /** Most recent last. */
  discardPile: readonly CardInstance[];
  removedFromRun: readonly CardInstance[];
  inPlay: readonly CardInstance[];
  hand: readonly CardInstance[];
  /** The one open offer. The next waits for it and for a legal hand. */
  offer: DrawOffer | null;
  queue: readonly PendingDraw[];
  /** Kept cards that cast at once (Empty Mind). RULES-09 casts them. */
  castNow: readonly CardInstance[];
  /** Prophet. Draws wait for it, so the hider's view of the top stays true. */
  reorder: PendingReorder | null;
  /** Empty Mind. It lapses when the next question is asked (Q-RULE-22). */
  search: PendingSearch | null;
  /** Sum of the Expand powerups played this run. */
  limitBonus: number;
  /** Open Mind cast or Sniper failed. */
  unlimited: boolean;
  modifiers: RewardModifiers;
  /** Offers created so far; numbers the next one. */
  offerCount: number;
  /** Reshuffles so far; the RNG counter of the next one. */
  reshuffles: number;
}

export function emptyDeck(): DeckState {
  return {
    drawPile: [],
    discardPile: [],
    removedFromRun: [],
    inPlay: [],
    hand: [],
    offer: null,
    queue: [],
    castNow: [],
    reorder: null,
    search: null,
    limitBonus: 0,
    unlimited: false,
    modifiers: { noMoreDraws: false, chaliceCharges: 0, divineBlessing: false },
    offerCount: 0,
    reshuffles: 0,
  };
}

// ---------------------------------------------------------------------------
// Derived hand state (01 §6.1, §6.2)

export function handLimit(deck: DeckState): number | "unlimited" {
  return deck.unlimited ? "unlimited" : BASE_HAND_LIMIT + deck.limitBonus;
}

/** Cards above the limit. The hider must discard or play them (§6.2). */
export function handOverflow(deck: DeckState): number {
  const limit = handLimit(deck);
  return limit === "unlimited" ? 0 : Math.max(0, deck.hand.length - limit);
}

export type Obligation =
  | { kind: "reduce_hand"; excess: number }
  | { kind: "resolve_draw_offer"; offerId: OfferId }
  | { kind: "cast_now"; cardId: CardId }
  | { kind: "reorder_top"; count: number }
  | { kind: "empty_mind_pick"; remaining: number };

/** What the hider owes before the deck moves on (01 §1.5). */
export function obligations(deck: DeckState): Obligation[] {
  const out: Obligation[] = [];
  const excess = handOverflow(deck);
  if (excess > 0) out.push({ kind: "reduce_hand", excess });
  if (deck.offer !== null) {
    out.push({ kind: "resolve_draw_offer", offerId: deck.offer.id });
  }
  for (const c of deck.castNow) out.push({ kind: "cast_now", cardId: c.id });
  if (deck.reorder !== null) {
    out.push({ kind: "reorder_top", count: deck.reorder.count });
  }
  if (deck.search !== null) {
    out.push({ kind: "empty_mind_pick", remaining: deck.search.picks });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Events

type DeckEv<T extends string, P> = DomainEvent<T, P>;

export type DiscardReason =
  | "voluntary"
  | "overflow"
  | "cost"
  | "move"
  | "powerup"
  | "curse";

export type RewardModifierChange =
  | { modifier: "no_more_draws" }
  | { modifier: "divine_blessing" }
  /** Adds charges. Overflowing Chalice adds 3. */
  | { modifier: "chalice"; charges: number };

export type RewardSkipReason =
  | "no_more_draws"
  | "late"
  | "vetoed"
  | "forfeited"
  | "soothsayer_miss";

export type DeckEvent =
  | DeckEv<"DeckShuffled", { order: readonly CardInstance[] }>
  | DeckEv<"DiscardPileReshuffled", { order: readonly CardInstance[] }>
  /** The draw pile was shuffled again (5-Minute King, Empty Mind). */
  | DeckEv<"DrawPileReshuffled", {
    order: readonly CardInstance[];
    cause: string;
  }>
  /** Cards left the run from the draw and discard piles (5-Minute King). */
  | DeckEv<"CardsRemovedFromRun", {
    cardIds: readonly CardId[];
    /** The curse that removed them. */
    cause: string;
    /** How many left the run. The only part everyone sees. */
    count: number;
  }>
  /** Prophet: the hider sees the top cards, in their order. */
  | DeckEv<"DeckReorderOpened", {
    curseId: Id<"CurseInstance">;
    cards: readonly CardInstance[];
  }>
  | DeckEv<"DeckReordered", {
    curseId: Id<"CurseInstance">;
    /** The new order of the top cards, top first. */
    order: readonly CardId[];
  }>
  /**
   * Empty Mind: the hider sees the draw pile. `cards` is sorted by card id,
   * which the shuffle does not touch, so it says nothing of the order.
   */
  | DeckEv<"DeckSearchOpened", {
    curseId: Id<"CurseInstance">;
    picks: number;
    cards: readonly CardInstance[];
  }>
  | DeckEv<"DeckSearched", {
    curseId: Id<"CurseInstance">;
    picked: readonly CardId[];
    /** The next question was asked first: the picks are forfeited. */
    lapsed: boolean;
    handSize: number;
  }>
  | DeckEv<"RewardPlanned", {
    questionId: Id<"Question">;
    steps: readonly PendingDraw[];
    skipped: RewardSkipReason | null;
    chaliceConsumed: boolean;
  }>
  | DeckEv<"DrawQueued", { draw: PendingDraw }>
  | DeckEv<"DrawOfferCreated", {
    offerId: OfferId;
    source: DrawSource;
    revealed: readonly CardInstance[];
    keep: number;
    sequenceIndex: number;
    sequenceLength: number;
    pickBy: Temporal.Instant | null;
  }>
  | DeckEv<"DrawOfferResolved", {
    offerId: OfferId;
    kept: readonly CardId[];
    discarded: readonly CardId[];
    /** Kept cards that are cast at once instead of entering the hand. */
    castNow: readonly CardId[];
    handSize: number;
    /** The pick window ran out and the server picked. */
    auto: boolean;
  }>
  | DeckEv<"CardsDrawnDirect", {
    source: DrawSource;
    cards: readonly CardInstance[];
    castNow: readonly CardId[];
    handSize: number;
    sequenceIndex: number;
    sequenceLength: number;
  }>
  | DeckEv<"CardsDiscarded", {
    cardIds: readonly CardId[];
    reason: DiscardReason;
    /**
     * `removed` for cards that leave the run (Move, 5-Minute King).
     * `in_play` for a cast curse that stays active (RULES-09).
     */
    to: "discard" | "removed" | "in_play";
    handSize: number;
  }>
  | DeckEv<"HandLimitChanged", {
    delta: number;
    unlimited: boolean;
    cause: string;
  }>
  | DeckEv<"RewardModifierChanged", RewardModifierChange>
  | DeckEv<"PickWindowExtended", {
    from: Temporal.Instant;
    to: Temporal.Instant;
    extendBy: Temporal.Duration;
  }>;

export type DeckEventType = DeckEvent["type"];

const SIZE_ONLY = (p: { handSize: number }) => pick(p, ["handSize"]);
const END = [{ kind: "end_of_run", project: "full" }] as const;

/**
 * Hider team only. The deck order is server-only and shows at the end of the
 * game, when the seed is revealed. Events that change the hand size give
 * everyone else that size and nothing more.
 */
export const deckVisibility = defineVisibility<DeckEvent>({
  DeckShuffled: {
    visibility: "server_only",
    redact: (p) => ({ drawPileSize: p.order.length }),
    reveals: [{ kind: "end_of_game", project: "full" }],
  },
  DiscardPileReshuffled: {
    visibility: "server_only",
    redact: () => ({}),
    reveals: [{ kind: "end_of_game", project: "full" }],
  },
  // The reshuffled order is as secret as the first one.
  DrawPileReshuffled: {
    visibility: "server_only",
    redact: () => ({}),
    reveals: [{ kind: "end_of_game", project: "full" }],
  },
  // Everyone else sees that cards left the run, and how many.
  CardsRemovedFromRun: {
    visibility: "hider_team",
    redact: (p) => pick(p, ["count"]),
    reveals: END,
  },
  DeckReorderOpened: { visibility: "hider_team", reveals: END },
  DeckReordered: { visibility: "hider_team", reveals: END },
  DeckSearchOpened: { visibility: "hider_team", reveals: END },
  DeckSearched: {
    visibility: "hider_team",
    redact: SIZE_ONLY,
    reveals: END,
  },
  RewardPlanned: { visibility: "hider_team", reveals: END },
  DrawQueued: { visibility: "hider_team", reveals: END },
  DrawOfferCreated: { visibility: "hider_team", reveals: END },
  DrawOfferResolved: {
    visibility: "hider_team",
    redact: SIZE_ONLY,
    reveals: END,
  },
  CardsDrawnDirect: {
    visibility: "hider_team",
    redact: SIZE_ONLY,
    reveals: END,
  },
  CardsDiscarded: {
    visibility: "hider_team",
    redact: SIZE_ONLY,
    reveals: END,
  },
  HandLimitChanged: { visibility: "hider_team", reveals: END },
  RewardModifierChanged: { visibility: "hider_team", reveals: END },
  PickWindowExtended: { visibility: "hider_team", reveals: END },
});

// ---------------------------------------------------------------------------
// Intents

/** Actors: `system` for the first group, the hider team for the second. */
export type DeckIntent =
  // Fed by the question module (RULES-06).
  | Intent<"EarnReward", RewardInput>
  // Fed by powerups and curses (RULES-08, RULES-09).
  | Intent<"GrantDraw", {
    source: GrantedDrawSource;
    draw: number;
    keep: number | "all";
    pickWindow?: Temporal.Duration;
  }>
  | Intent<"SetRewardModifier", RewardModifierChange>
  | Intent<"ChangeHandLimit", {
    delta?: number;
    unlimited?: boolean;
    cause: string;
  }>
  | Intent<"OutageGrace", {
    from: Temporal.Instant;
    to: Temporal.Instant;
  }>
  // Fed by the deck-changing curses (RULES-11c).
  /** 5-Minute King: the cards leave the run, then the draw pile is reshuffled. */
  | Intent<"RemoveFromDeck", { defIds: readonly CardDefId[]; cause: string }>
  | Intent<"OpenReorder", { curseId: Id<"CurseInstance">; count: number }>
  | Intent<"OpenSearch", { curseId: Id<"CurseInstance">; picks: number }>
  /** The next question was asked before Empty Mind's picks were made. */
  | Intent<"LapseSearch", Record<string, never>>
  // Hider team.
  | Intent<"ReorderTop", { order: readonly CardId[] }>
  | Intent<"SearchPick", { cardIds: readonly CardId[] }>
  | Intent<"ResolveDrawOffer", { offerId: OfferId; keep: readonly CardId[] }>
  | Intent<"DiscardCards", {
    cardIds: readonly CardId[];
    /** The curse machine sets these (RULES-09). Default: voluntary, discard. */
    reason?: DiscardReason;
    to?: "discard" | "removed" | "in_play";
  }>;

export const DECK_INTENT_TYPES: ReadonlySet<string> = new Set<
  DeckIntent["type"]
>([
  "EarnReward",
  "GrantDraw",
  "SetRewardModifier",
  "ChangeHandLimit",
  "OutageGrace",
  "RemoveFromDeck",
  "OpenReorder",
  "OpenSearch",
  "LapseSearch",
  "ReorderTop",
  "SearchPick",
  "ResolveDrawOffer",
  "DiscardCards",
]);

export const DECK_SYSTEM_INTENTS: ReadonlySet<string> = new Set<
  DeckIntent["type"]
>([
  "EarnReward",
  "GrantDraw",
  "SetRewardModifier",
  "ChangeHandLimit",
  "OutageGrace",
  "RemoveFromDeck",
  "OpenReorder",
  "OpenSearch",
  "LapseSearch",
]);
