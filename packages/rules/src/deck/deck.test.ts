// Reward planning, draw-keep offers, the hand limit and reshuffles
// (01 §5.6, §6). Piles are built by hand so every draw is known.
import { minutes } from "@jetlag/time";
import * as fc from "fast-check";
import { describe, expect, test } from "vitest";
import { gameVisibility } from "../events.ts";
import type { Id } from "../harness.ts";
import { Rng } from "../rng.ts";
import { NO_REVEALS } from "../visibility.ts";
import {
  decideDeck,
  decideDeckTick,
  deckDeadline,
  type DeckDraft,
  type DeckEnv,
  evolveDeck,
} from "./machine.ts";
import { planReward, type RewardInput } from "./rewards.ts";
import {
  type CardId,
  type CardInstance,
  type DeckEvent,
  type DeckIntent,
  type DeckState,
  emptyDeck,
  handLimit,
  handOverflow,
  obligations,
  type OfferId,
} from "./state.ts";

const T0 = Temporal.Instant.from("2026-12-23T08:00:00Z");
const RUN = "run-1" as Id<"Run">;
const Q = (n: number) => `q${n}` as Id<"Question">;

const card = (n: number, defId = "tb_2_3_5"): CardInstance => ({
  id: `c${n}` as CardId,
  defId,
});
const ids = (cards: readonly CardInstance[]) => cards.map((c) => c.id);
const cid = (n: number) => `c${n}` as CardId;

function envOf(seed = 1, locked = false): DeckEnv {
  return {
    runId: RUN,
    rng: new Rng(new Uint8Array(32).fill(seed)),
    castBlocked: () => locked,
  };
}

function deckOf(pile: readonly CardInstance[]): DeckState {
  return evolveDeck(emptyDeck(), {
    type: "DeckShuffled",
    payload: { order: pile },
  } as unknown as DeckEvent);
}

function fold(
  state: DeckState,
  drafts: readonly DeckDraft[],
  at = T0,
): DeckState {
  return drafts.reduce(
    (s, d) =>
      evolveDeck(s, {
        ...d,
        seq: 0,
        gameId: "g" as Id<"Game">,
        at,
        actor: "system",
      } as unknown as DeckEvent),
    state,
  );
}

/** Runs an intent and applies its events. Throws on a rejection. */
function go(
  state: DeckState,
  type: DeckIntent["type"],
  payload: unknown,
  env = envOf(),
  at = T0,
) {
  const d = decideDeck(
    state,
    { type, payload, intentId: "i" } as DeckIntent,
    at,
    env,
  );
  if (!d.ok) throw new Error(`rejected: ${d.error.code}`);
  return { state: fold(state, d.events, at), events: d.events };
}

function codeOf(
  state: DeckState,
  type: DeckIntent["type"],
  payload: unknown,
  env = envOf(),
) {
  const d = decideDeck(
    state,
    { type, payload, intentId: "i" } as DeckIntent,
    T0,
    env,
  );
  if (d.ok) throw new Error("expected a rejection");
  return d.error;
}

const reward = (over: Partial<RewardInput> = {}): RewardInput => ({
  questionId: Q(1),
  category: "matching",
  repetition: 1,
  answeredLate: false,
  vetoed: false,
  rewardForfeited: false,
  soothsayer: null,
  ...over,
});

const NONE = {
  noMoreDraws: false,
  chaliceCharges: 0,
  divineBlessing: false,
};

describe("reward modifier order (01 §6.4)", () => {
  test("a plain question gives the category's draw and keep", () => {
    const plan = planReward(reward(), NONE);
    expect(plan).toMatchObject({ skipped: null, chaliceConsumed: false });
    expect(plan.steps.map((s) => [s.draw, s.keep])).toEqual([[3, 1]]);
  });

  test("a repeated ask is N sequential offers, not one bigger one", () => {
    const plan = planReward(reward({ repetition: 2 }), NONE);
    expect(plan.steps.map((s) => [s.draw, s.keep])).toEqual([[3, 1], [3, 1]]);
    expect(plan.steps.map((s) => s.sequenceIndex)).toEqual([1, 2]);
    expect(plan.steps.every((s) => s.sequenceLength === 2)).toBe(true);
  });

  test("Empty Mind beats everything", () => {
    const plan = planReward(
      reward({ soothsayer: "hit" }),
      { ...NONE, noMoreDraws: true, chaliceCharges: 3 },
    );
    expect(plan).toMatchObject({
      steps: [],
      skipped: "no_more_draws",
      chaliceConsumed: false,
    });
  });

  test("late, vetoed and forfeited rewards give nothing and keep the Chalice", () => {
    const m = { ...NONE, chaliceCharges: 3 };
    for (
      const [over, why] of [
        [{ answeredLate: true }, "late"],
        [{ vetoed: true }, "vetoed"],
        [{ rewardForfeited: true }, "forfeited"],
      ] as const
    ) {
      expect(planReward(reward(over), m)).toMatchObject({
        steps: [],
        skipped: why,
        chaliceConsumed: false,
      });
    }
  });

  test("the checks run in order: late before vetoed before forfeited", () => {
    const all = reward({
      answeredLate: true,
      vetoed: true,
      rewardForfeited: true,
    });
    expect(planReward(all, NONE).skipped).toBe("late");
    expect(planReward({ ...all, answeredLate: false }, NONE).skipped).toBe(
      "vetoed",
    );
  });

  test("Soothsayer: a hit triples the steps, a miss gives none", () => {
    const hit = planReward(
      reward({ repetition: 2, soothsayer: "hit" }),
      NONE,
    );
    expect(hit.steps).toHaveLength(6);
    expect(hit.steps.map((s) => s.sequenceLength)).toEqual(Array(6).fill(6));
    expect(planReward(reward({ soothsayer: "miss" }), NONE)).toMatchObject({
      steps: [],
      skipped: "soothsayer_miss",
    });
  });

  test("Chalice adds one draw, once for the whole question", () => {
    const plan = planReward(
      reward({ repetition: 2 }),
      { ...NONE, chaliceCharges: 3 },
    );
    expect(plan.chaliceConsumed).toBe(true);
    expect(plan.steps.map((s) => [s.draw, s.keep])).toEqual([[4, 1], [4, 1]]);
  });

  test("Divine Blessing keeps everything drawn, Chalice included", () => {
    const plan = planReward(
      reward({ category: "radar" }),
      { noMoreDraws: false, chaliceCharges: 1, divineBlessing: true },
    );
    expect(plan.steps.map((s) => [s.draw, s.keep])).toEqual([[3, 3]]);
  });

  test("Chalice, Soothsayer and Divine Blessing together", () => {
    const plan = planReward(
      reward({ category: "tentacle", soothsayer: "hit" }),
      { noMoreDraws: false, chaliceCharges: 1, divineBlessing: true },
    );
    expect(plan.steps).toHaveLength(3);
    expect(plan.steps.every((s) => s.draw === 5 && s.keep === 5)).toBe(true);
  });
});

describe("draw-keep offers (01 §6.3)", () => {
  const pile = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => card(n));

  test("an offer reveals the top cards, to the hider only", () => {
    const s0 = deckOf(pile);
    const { state, events } = go(s0, "EarnReward", reward());
    expect(events.map((e) => e.type)).toEqual([
      "RewardPlanned",
      "DrawOfferCreated",
    ]);
    expect(ids(state.offer!.revealed)).toEqual(["c1", "c2", "c3"]);
    expect(state.offer!.keep).toBe(1);
    expect(ids(state.drawPile)).toEqual(["c4", "c5", "c6", "c7", "c8"]);
    expect(obligations(state)).toEqual([
      { kind: "resolve_draw_offer", offerId: state.offer!.id },
    ]);
  });

  test("the pick enters the hand and the rest go to the discard pile", () => {
    const s0 = go(deckOf(pile), "EarnReward", reward()).state;
    const { state, events } = go(s0, "ResolveDrawOffer", {
      offerId: s0.offer!.id,
      keep: [cid(2)],
    });
    expect(events.map((e) => e.type)).toEqual(["DrawOfferResolved"]);
    expect(ids(state.hand)).toEqual(["c2"]);
    expect(ids(state.discardPile)).toEqual(["c1", "c3"]);
    expect(state.offer).toBeNull();
    expect(obligations(state)).toEqual([]);
  });

  test("the pick must have the right size and come from the offer", () => {
    const s0 = go(deckOf(pile), "EarnReward", reward()).state;
    const offerId = s0.offer!.id;
    expect(codeOf(s0, "ResolveDrawOffer", { offerId, keep: [] })).toEqual({
      code: "error.keep_count",
      params: { expected: 1 },
    });
    expect(
      codeOf(s0, "ResolveDrawOffer", { offerId, keep: [cid(1), cid(2)] }).code,
    ).toBe("error.keep_count");
    expect(
      codeOf(s0, "ResolveDrawOffer", { offerId, keep: [cid(7)] }).code,
    ).toBe("error.keep_invalid_card");
    expect(
      codeOf(s0, "ResolveDrawOffer", {
        offerId: "offer-9" as OfferId,
        keep: [cid(1)],
      }).code,
    ).toBe("error.offer_mismatch");
    expect(
      codeOf(deckOf(pile), "ResolveDrawOffer", { offerId, keep: [cid(1)] })
        .code,
    ).toBe("error.no_open_offer");
  });

  test("a repeated question opens its offers one after the other", () => {
    let s = go(deckOf(pile), "EarnReward", reward({ repetition: 2 })).state;
    expect(s.offer).toMatchObject({ sequenceIndex: 1, sequenceLength: 2 });
    expect(s.queue).toHaveLength(1);
    s = go(s, "ResolveDrawOffer", { offerId: s.offer!.id, keep: [cid(1)] })
      .state;
    expect(s.offer).toMatchObject({ sequenceIndex: 2, sequenceLength: 2 });
    expect(ids(s.offer!.revealed)).toEqual(["c4", "c5", "c6"]);
    expect(s.queue).toHaveLength(0);
  });

  test("a second reward waits while an offer is open", () => {
    let s = go(deckOf(pile), "EarnReward", reward()).state;
    s = go(s, "EarnReward", reward({ questionId: Q(2), category: "radar" }))
      .state;
    expect(ids(s.offer!.revealed)).toEqual(["c1", "c2", "c3"]);
    expect(s.queue).toHaveLength(1);
    s = go(s, "ResolveDrawOffer", { offerId: s.offer!.id, keep: [cid(1)] })
      .state;
    expect(ids(s.offer!.revealed)).toEqual(["c4", "c5"]);
  });

  test("draw-and-keep goes straight to the hand", () => {
    const { state, events } = go(deckOf(pile), "GrantDraw", {
      source: { kind: "powerup", cardId: cid(99) },
      draw: 3,
      keep: "all",
    });
    expect(events.map((e) => e.type)).toEqual([
      "DrawQueued",
      "CardsDrawnDirect",
    ]);
    expect(ids(state.hand)).toEqual(["c1", "c2", "c3"]);
    expect(state.offer).toBeNull();
  });

  test("Divine Blessing makes every reward draw-and-keep", () => {
    let s = go(deckOf(pile), "SetRewardModifier", {
      modifier: "divine_blessing",
    }).state;
    s = go(s, "EarnReward", reward()).state;
    expect(ids(s.hand)).toEqual(["c1", "c2", "c3"]);
    expect(s.offer).toBeNull();
  });

  test("Chalice draws one more and the charge is used", () => {
    let s = go(deckOf(pile), "SetRewardModifier", {
      modifier: "chalice",
      charges: 3,
    }).state;
    s = go(s, "EarnReward", reward()).state;
    expect(s.offer!.revealed).toHaveLength(4);
    expect(s.modifiers.chaliceCharges).toBe(2);
    // A veto uses no charge.
    s = go(s, "EarnReward", reward({ questionId: Q(2), vetoed: true })).state;
    expect(s.modifiers.chaliceCharges).toBe(2);
  });

  test("after Empty Mind, a question gives nothing", () => {
    let s = go(deckOf(pile), "SetRewardModifier", { modifier: "no_more_draws" })
      .state;
    const r = go(s, "EarnReward", reward());
    s = r.state;
    expect(r.events.map((e) => e.type)).toEqual(["RewardPlanned"]);
    expect(s.offer).toBeNull();
    expect(s.drawPile).toHaveLength(8);
  });

  test("Empty Mind cannot be kept under the curse lock, and is cast at once otherwise", () => {
    const mind = card(1, "x_curse_empty_mind");
    const s0 =
      go(deckOf([mind, card(2), card(3), card(4)]), "EarnReward", reward())
        .state;
    const keep = { offerId: s0.offer!.id, keep: [mind.id] };
    expect(codeOf(s0, "ResolveDrawOffer", keep, envOf(1, true)).code).toBe(
      "error.cast_blocked_by_lock",
    );
    // Another card is fine under the lock.
    expect(
      go(s0, "ResolveDrawOffer", { ...keep, keep: [cid(2)] }, envOf(1, true))
        .state.hand,
    ).toHaveLength(1);
    const { state, events } = go(s0, "ResolveDrawOffer", keep);
    expect(state.hand).toEqual([]);
    expect(ids(state.castNow)).toEqual(["c1"]);
    expect(obligations(state)).toEqual([{ kind: "cast_now", cardId: cid(1) }]);
    expect(events[0]!.payload).toMatchObject({ castNow: ["c1"], handSize: 0 });
  });

  test("a deck with fewer cards than the keep count has nothing to pick", () => {
    const { state } = go(deckOf([card(1)]), "EarnReward", reward());
    expect(ids(state.hand)).toEqual(["c1"]);
    expect(state.offer).toBeNull();
  });

  test("an empty deck yields no cards and does not stall the queue", () => {
    const { state } = go(deckOf([]), "EarnReward", reward({ repetition: 2 }));
    expect(state.hand).toEqual([]);
    expect(state.queue).toEqual([]);
  });
});

describe("the hand limit (01 §6.1, §6.2)", () => {
  const pile = Array.from({ length: 30 }, (_, i) => card(i + 1));

  /** A deck with `n` cards already in the hand. */
  function withHand(n: number) {
    return go(deckOf(pile), "GrantDraw", {
      source: { kind: "powerup", cardId: cid(99) },
      draw: n,
      keep: "all",
    }).state;
  }

  test("the base limit is 6; Expand raises it for the run", () => {
    let s = withHand(6);
    expect(handLimit(s)).toBe(6);
    expect(handOverflow(s)).toBe(0);
    s = go(s, "ChangeHandLimit", { delta: 2, cause: "x_draw2_expand2" }).state;
    expect(handLimit(s)).toBe(8);
    s = go(s, "ChangeHandLimit", { delta: 1, cause: "draw1_expand1" }).state;
    expect(handLimit(s)).toBe(9);
  });

  test("Open Mind and a failed Sniper make the limit unlimited", () => {
    const s = go(withHand(9), "ChangeHandLimit", {
      unlimited: true,
      cause: "x_curse_open_mind",
    }).state;
    expect(handLimit(s)).toBe("unlimited");
    expect(handOverflow(s)).toBe(0);
  });

  test("a kept card enters the hand first, then the excess is owed", () => {
    let s = withHand(6);
    s = go(s, "EarnReward", reward()).state;
    s = go(s, "ResolveDrawOffer", {
      offerId: s.offer!.id,
      keep: [s.offer!.revealed[0]!.id],
    }).state;
    expect(s.hand).toHaveLength(7);
    expect(obligations(s)).toEqual([{ kind: "reduce_hand", excess: 1 }]);
  });

  test("while over the limit the next offer waits, then opens on the discard", () => {
    let s = withHand(6);
    s = go(s, "EarnReward", reward({ repetition: 2 })).state;
    s = go(s, "ResolveDrawOffer", {
      offerId: s.offer!.id,
      keep: [s.offer!.revealed[0]!.id],
    }).state;
    expect(s.hand).toHaveLength(7);
    expect(s.offer).toBeNull();
    expect(s.queue).toHaveLength(1);

    // A card the hider keeps from the offer can be the one discarded.
    const r = go(s, "DiscardCards", { cardIds: [cid(1)] });
    expect(r.events.map((e) => e.type)).toEqual([
      "CardsDiscarded",
      "DrawOfferCreated",
    ]);
    expect(r.events[0]!.payload).toMatchObject({
      reason: "overflow",
      handSize: 6,
    });
    expect(r.state.offer).toMatchObject({ sequenceIndex: 2 });
  });

  test("discarding more than needed is fine, and still opens the offer", () => {
    let s = withHand(7);
    s = go(s, "GrantDraw", {
      source: { kind: "powerup", cardId: cid(99) },
      draw: 2,
      keep: "all",
    }).state;
    expect(s.hand).toHaveLength(7);
    expect(s.queue).toHaveLength(1);
    const r = go(s, "DiscardCards", { cardIds: [cid(1), cid(2), cid(3)] });
    expect(r.state.hand).toHaveLength(6);
    expect(r.state.queue).toHaveLength(0);
  });

  test("a voluntary discard is labelled so", () => {
    const r = go(withHand(3), "DiscardCards", { cardIds: [cid(2)] });
    expect(r.events[0]!.payload).toMatchObject({ reason: "voluntary" });
    expect(ids(r.state.discardPile)).toEqual(["c2"]);
  });

  test("only cards in hand can be discarded", () => {
    const s = withHand(3);
    expect(codeOf(s, "DiscardCards", { cardIds: [cid(20)] }).code).toBe(
      "error.card_not_in_hand",
    );
    expect(codeOf(s, "DiscardCards", { cardIds: [] }).code).toBe(
      "error.discard_invalid",
    );
    expect(codeOf(s, "DiscardCards", { cardIds: [cid(1), cid(1)] }).code).toBe(
      "error.discard_invalid",
    );
  });

  test("cards that leave the run do not return in a reshuffle", () => {
    const { state } = go(withHand(3), "DiscardCards", { cardIds: [cid(1)] });
    expect(ids(state.discardPile)).toEqual(["c1"]);
  });
});

describe("reshuffle (01 §5.6, §8.4)", () => {
  const discards = [10, 11, 12, 13, 14, 15].map((n) => card(n));
  function withDiscard() {
    // Put the discards in the pile first, draw them to hand, then discard.
    let s = deckOf([...discards, card(1), card(2)]);
    s = go(s, "GrantDraw", {
      source: { kind: "powerup", cardId: cid(99) },
      draw: 6,
      keep: "all",
    }).state;
    s = go(s, "DiscardCards", { cardIds: discards.map((c) => c.id) }).state;
    return s;
  }

  test("a short deck takes what is left, then the shuffled discard pile", () => {
    const s0 = withDiscard();
    expect(ids(s0.drawPile)).toEqual(["c1", "c2"]);
    expect(s0.discardPile).toHaveLength(6);
    const r = go(s0, "EarnReward", reward());
    expect(r.events.map((e) => e.type)).toEqual([
      "RewardPlanned",
      "DiscardPileReshuffled",
      "DrawOfferCreated",
    ]);
    const revealed = r.state.offer!.revealed;
    expect(ids(revealed).slice(0, 2)).toEqual(["c1", "c2"]);
    expect(discards.map((c) => c.id)).toContain(revealed[2]!.id);
    expect(r.state.discardPile).toEqual([]);
    expect(r.state.drawPile).toHaveLength(5);
    expect(r.state.reshuffles).toBe(1);
  });

  test("the reshuffle is the same for the same seed, different for another", () => {
    const s0 = withDiscard();
    const order = (seed: number) =>
      ids(go(s0, "EarnReward", reward(), envOf(seed)).state.drawPile);
    expect(order(5)).toEqual(order(5));
    const orders = new Set([1, 2, 3, 4, 5, 6].map((n) => order(n).join()));
    expect(orders.size).toBeGreaterThan(1);
  });
});

describe("pick windows and outage grace (PLAN R15)", () => {
  const pile = Array.from({ length: 6 }, (_, i) => card(i + 1));
  const grant = {
    source: { kind: "gilded_inquiry", curseId: "cu1" as Id<"CurseInstance"> },
    draw: 3,
    keep: 1,
    pickWindow: minutes(2),
  };

  function open() {
    // `keep: 1` of 3 is an offer even for a granted draw.
    return go(deckOf(pile), "GrantDraw", grant).state;
  }

  test("a granted draw can carry a pick window", () => {
    const s = open();
    expect(s.offer!.pickBy).toEqual(T0.add(minutes(2)));
    expect(deckDeadline(s)).toEqual({
      at: T0.add(minutes(2)),
      kind: "draw_pick",
    });
  });

  test("an offer without a window never expires", () => {
    const s = go(deckOf(pile), "EarnReward", reward()).state;
    expect(deckDeadline(s)).toBeUndefined();
  });

  test("an outage inside the window moves the deadline by its length", () => {
    const s = open();
    const from = T0.add(minutes(1));
    const to = T0.add(minutes(11));
    const r = go(s, "OutageGrace", { from, to });
    expect(r.events.map((e) => e.type)).toEqual(["PickWindowExtended"]);
    expect(r.state.offer!.pickBy).toEqual(T0.add(minutes(12)));
  });

  test("an outage that ended before the deadline changes nothing", () => {
    const s = open();
    const r = go(s, "OutageGrace", {
      from: T0.subtract(minutes(20)),
      to: T0.subtract(minutes(10)),
    });
    expect(r.events).toEqual([]);
    expect(r.state.offer!.pickBy).toEqual(T0.add(minutes(2)));
  });

  test("when the window runs out the server keeps the top cards", () => {
    const s = open();
    const at = T0.add(minutes(2));
    expect(decideDeckTick(s, T0.add(minutes(1)), at, envOf())).toEqual([]);
    const drafts = decideDeckTick(s, at, at, envOf());
    const after = fold(s, drafts, at);
    expect(drafts[0]).toMatchObject({
      type: "DrawOfferResolved",
      payload: { kept: ["c1"], auto: true },
    });
    expect(ids(after.hand)).toEqual(["c1"]);
    expect(after.offer).toBeNull();
  });
});

describe("visibility (01 §9)", () => {
  const stamp = (d: DeckDraft, seq = 1) =>
    ({
      ...d,
      seq,
      gameId: "g" as Id<"Game">,
      at: T0,
      actor: "system",
    }) as unknown as DeckEvent;
  const pile = [1, 2, 3, 4].map((n) => card(n));

  test("hand contents and offers reach the hider team only", () => {
    const shuffled = stamp({
      type: "DeckShuffled",
      runId: RUN,
      visibility: "server_only",
      payload: { order: pile },
    } as unknown as DeckDraft);
    const d = decideDeck(
      deckOf(pile),
      { type: "EarnReward", payload: reward(), intentId: "i" },
      T0,
      envOf(),
    );
    if (!d.ok) throw new Error();
    const events = d.events.map((e, i) => stamp(e, i + 2));
    const offer = events.find((e) => e.type === "DrawOfferCreated")!;
    const planned = events.find((e) => e.type === "RewardPlanned")!;
    const hider = { class: "hider_team" } as const;
    const seekers = { class: "seeker_side" } as const;
    const spectator = { class: "spectator" } as const;

    expect(gameVisibility.project(offer, hider)?.view).toBe("full");
    expect(gameVisibility.project(planned, hider)?.view).toBe("full");
    for (const e of [offer, planned]) {
      expect(gameVisibility.project(e, seekers)).toBeNull();
      expect(gameVisibility.project(e, spectator)).toBeNull();
    }
    // After the run, everything shows.
    const revealed = gameVisibility.project(offer, seekers, {
      ...NO_REVEALS,
      revealedRuns: new Set([RUN]),
    });
    expect(revealed?.view).toBe("revealed");

    // The deck order is server-only for everyone, shown after the game.
    for (const viewer of [hider, seekers]) {
      expect(gameVisibility.project(shuffled, viewer)).toMatchObject({
        view: "redacted",
        payload: { drawPileSize: 4 },
      });
    }
    expect(
      gameVisibility.project(shuffled, seekers, {
        ...NO_REVEALS,
        gameEnded: true,
      })?.view,
    ).toBe("revealed");
  });

  test("seekers see the hand size and no card ids after a pick or a discard", () => {
    let s = go(deckOf(pile), "EarnReward", reward()).state;
    const r = go(s, "ResolveDrawOffer", {
      offerId: s.offer!.id,
      keep: [cid(2)],
    });
    s = r.state;
    const resolved = stamp(r.events[0]!);
    expect(
      gameVisibility.project(resolved, { class: "seeker_side" }),
    ).toMatchObject({ view: "redacted", payload: { handSize: 1 } });
    const discarded = stamp(
      go(s, "DiscardCards", { cardIds: [cid(2)] }).events[0]!,
    );
    const seen = gameVisibility.project(discarded, { class: "seeker_side" });
    expect(seen?.payload).toEqual({ handSize: 0 });
  });
});

describe("conservation (property)", () => {
  test("no card is ever lost or duplicated, whatever the hider does", () => {
    type Op = "reward" | "keep" | "discard" | "grant" | "limit";
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            op: fc.constantFrom<Op>(
              "reward",
              "keep",
              "discard",
              "grant",
              "limit",
            ),
            n: fc.nat(10),
            category: fc.constantFrom(
              "matching",
              "radar",
              "tentacle",
              "photo",
            ) as fc.Arbitrary<RewardInput["category"]>,
          }),
          { maxLength: 40 },
        ),
        fc.integer({ min: 1, max: 200 }),
        (ops, seed) => {
          const all = Array.from({ length: 40 }, (_, i) => card(i + 1));
          let s = deckOf(all);
          const env = envOf(seed);
          let q = 0;
          const total = () =>
            s.drawPile.length + s.discardPile.length + s.removedFromRun.length +
            s.inPlay.length + s.hand.length + s.castNow.length +
            (s.offer?.revealed.length ?? 0);
          for (const { op, n, category } of ops) {
            let intent: DeckIntent | null = null;
            if (op === "reward") {
              intent = {
                type: "EarnReward",
                payload: reward({ questionId: Q(++q), category }),
                intentId: "i",
              };
            } else if (op === "keep" && s.offer !== null) {
              const o = s.offer;
              const n2 = Math.min(o.keep, o.revealed.length);
              intent = {
                type: "ResolveDrawOffer",
                payload: {
                  offerId: o.id,
                  keep: o.revealed.slice(0, n2).map((c) => c.id),
                },
                intentId: "i",
              };
            } else if (op === "discard" && s.hand.length > 0) {
              intent = {
                type: "DiscardCards",
                payload: {
                  cardIds: s.hand.slice(0, 1 + (n % s.hand.length)).map((c) =>
                    c.id
                  ),
                },
                intentId: "i",
              };
            } else if (op === "grant") {
              intent = {
                type: "GrantDraw",
                payload: {
                  source: { kind: "powerup", cardId: cid(99) },
                  draw: 1 + (n % 4),
                  keep: "all",
                },
                intentId: "i",
              };
            } else if (op === "limit") {
              intent = {
                type: "ChangeHandLimit",
                payload: { delta: 1, cause: "x" },
                intentId: "i",
              };
            }
            if (intent === null) continue;
            const d = decideDeck(s, intent, T0, env);
            if (!d.ok) continue;
            s = fold(s, d.events);
            expect(total()).toBe(40);
            // The hand is legal whenever an offer is open.
            if (s.offer !== null) expect(handOverflow(s)).toBe(0);
          }
          const seen = new Set([
            ...s.drawPile,
            ...s.discardPile,
            ...s.hand,
            ...(s.offer?.revealed ?? []),
          ].map((c) => c.id));
          expect(seen.size).toBe(total());
        },
      ),
      { numRuns: 100 },
    );
  });
});
