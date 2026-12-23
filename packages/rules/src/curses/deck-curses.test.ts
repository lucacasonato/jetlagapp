// The curses that change the deck or end the run (RULES-11c; 01 §5.5.2):
// 5-Minute King, Prophet, Empty Mind and Sniper.
import { minutes, seconds } from "@jetlag/time";
import { describe, expect, test } from "vitest";
import { fixAt, HIDER, NEAR, project } from "../questions/scenario.ts";
import type { CardInstance } from "../deck/state.ts";
import { obligations } from "../deck/state.ts";
import { outageGraceIntent } from "../run/state.ts";
import type { Viewer } from "../visibility.ts";
import {
  B1,
  card,
  code,
  curses,
  deck,
  eventsOf,
  HOST,
  intent,
  ok,
  run,
  type T,
  toSeeking,
} from "./scenario.ts";

const SEEKER: Viewer = { class: "seeker_side" };

const cast = (cardId: string, extra: Record<string, unknown> = {}) =>
  intent("CastCurse", { cardId, ...extra } as never);

/** Unlimited hand, so the tests can hold what they need. */
function play(counts: Record<string, number>): T {
  const t = toSeeking(counts);
  ok(
    t,
    intent("ChangeHandLimit", { unlimited: true, cause: "test" }),
    "system",
  );
  return t;
}

const draw = (t: T, n = 1) =>
  ok(
    t,
    intent("GrantDraw", {
      source: { kind: "powerup", cardId: "x" },
      draw: n,
      keep: "all",
    } as never),
    "system",
  );

const held = (t: T, defId: string) =>
  deck(t).hand.filter((c) => c.defId === defId).length;

/** Draws one card at a time until the hand holds `n` of `defId`, or it is cast now. */
function drawUntil(t: T, defId: string, n = 1): void {
  for (let i = 0; i < 200; i++) {
    if (
      held(t, defId) >= n ||
      deck(t).castNow.some((c) => c.defId === defId)
    ) {
      return;
    }
    if (deck(t).drawPile.length === 0) break;
    draw(t);
  }
  throw new Error(`could not draw ${n} of ${defId}`);
}

const ids = (cards: readonly CardInstance[]) => cards.map((c) => c.id);

function ask(t: T) {
  return t.sim.submit(
    intent("AskQuestion", {
      catalogId: "radar.r1",
      askFix: fixAt(t.clock.now(), NEAR),
      manualPin: false,
      hiderFix: fixAt(t.clock.now(), HIDER),
    } as never),
    B1 as never,
  );
}

const types = (t: T) => t.sim.events.map((e) => e.type);
const payloads = (t: T, type: string) =>
  eventsOf(t, type).map((e) => e.payload as Record<string, unknown>);

describe("Curse of the 5-Minute King", () => {
  const king = () => {
    const t = play({
      x_curse_five_minute_king: 1,
      tb_2_3_5: 12,
      tb_4_6_10: 12,
    });
    drawUntil(t, "x_curse_five_minute_king");
    drawUntil(t, "tb_2_3_5", 3);
    // Some of them back in the discard pile, as if played or discarded.
    ok(t, intent("DiscardCards", { cardIds: [card(t, "tb_2_3_5", 2)] }));
    return t;
  };
  const pay = (t: T) => ({
    discard: { cardIds: [card(t, "tb_2_3_5"), card(t, "tb_2_3_5", 1)] },
  });

  test("removes every 2/3/5 bonus from the draw and discard piles, then reshuffles", () => {
    const t = king();
    const before = deck(t);
    const inPiles =
      [...before.drawPile, ...before.discardPile].filter((c) =>
        c.defId === "tb_2_3_5"
      ).length;
    expect(inPiles).toBeGreaterThan(0);
    const events = ok(t, cast(card(t, "x_curse_five_minute_king"), pay(t)));
    expect(events).toContain("CardsRemovedFromRun");
    expect(events).toContain("DrawPileReshuffled");
    const after = deck(t);
    for (const pile of [after.drawPile, after.discardPile]) {
      expect(pile.some((c) => c.defId === "tb_2_3_5")).toBe(false);
    }
    // The two that paid for the cast are among them.
    expect(after.removedFromRun.length).toBe(inPiles + 2);
    expect(after.removedFromRun.every((c) => c.defId === "tb_2_3_5")).toBe(
      true,
    );
    // The draw pile lost only those; nothing else left it.
    expect(after.drawPile).toHaveLength(
      before.drawPile.filter((c) => c.defId !== "tb_2_3_5").length,
    );
    expect(ids(after.drawPile).sort()).toEqual(
      ids(before.drawPile.filter((c) => c.defId !== "tb_2_3_5")).sort(),
    );
    expect(after.reshuffles).toBe(before.reshuffles + 1);
  });

  test("the hand keeps its 2/3/5 bonuses", () => {
    const t = king();
    const kept = held(t, "tb_2_3_5");
    ok(t, cast(card(t, "x_curse_five_minute_king"), pay(t)));
    // Two paid, the rest stay.
    expect(held(t, "tb_2_3_5")).toBe(kept - 2);
  });

  test("the reshuffle is seeded: the same game gives the same order", () => {
    const a = king();
    const b = king();
    ok(a, cast(card(a, "x_curse_five_minute_king"), pay(a)));
    ok(b, cast(card(b, "x_curse_five_minute_king"), pay(b)));
    expect(ids(deck(a).drawPile)).toEqual(ids(deck(b).drawPile));
  });

  test("seekers learn how many cards left the run, never which or the new order", () => {
    const t = king();
    ok(t, cast(card(t, "x_curse_five_minute_king"), pay(t)));
    const seen = project(t.sim as never, SEEKER);
    const removed = seen.find((e) => e.type === "CardsRemovedFromRun")!;
    expect(removed.view).toBe("redacted");
    expect(Object.keys(removed.payload as object)).toEqual(["count"]);
    const reshuffled = seen.find((e) => e.type === "DrawPileReshuffled")!;
    expect(reshuffled.payload).toEqual({});
    const json = JSON.stringify(seen.map((e) => e.payload));
    for (const c of deck(t).removedFromRun) {
      expect(json).not.toContain(`"${c.id}"`);
    }
    for (const c of deck(t).drawPile) expect(json).not.toContain(`"${c.id}"`);
  });
});

describe("Curse of the Prophet", () => {
  const prophet = () => {
    const t = play({
      x_curse_prophet: 1,
      tb_2_3_5: 15,
      tb_4_6_10: 15,
    });
    drawUntil(t, "x_curse_prophet");
    draw(t, 2);
    const id = card(t, "x_curse_prophet");
    const pay = deck(t).hand.filter((c) => c.id !== id).slice(0, 2);
    ok(t, cast(id, { discard: { cardIds: ids(pay) } }));
    return t;
  };
  const reorder = (t: T, order: readonly string[], actor = HOST) =>
    t.sim.submit(intent("ReorderTop", { order } as never), actor as never);

  test("the hider sees the top ten cards and owes their new order", () => {
    const t = prophet();
    const top = deck(t).drawPile.slice(0, 10);
    expect(deck(t).reorder).toMatchObject({ count: 10 });
    expect(payloads(t, "DeckReorderOpened")[0]!["cards"]).toEqual(top);
    expect(obligations(deck(t))).toContainEqual({
      kind: "reorder_top",
      count: 10,
    });
  });

  test("a new order is a permutation of exactly those ten", () => {
    const t = prophet();
    const top = ids(deck(t).drawPile.slice(0, 10));
    const rest = ids(deck(t).drawPile.slice(10));
    const bad = (order: string[]) => {
      const r = reorder(t, order);
      if (r.ok) throw new Error("accepted");
      return r.error.code;
    };
    expect(bad(top.slice(1))).toBe("error.reorder_invalid");
    expect(bad([...top.slice(1), rest[0]!])).toBe("error.reorder_invalid");
    expect(bad([...top.slice(1), top[1]!])).toBe("error.reorder_invalid");
    // Seekers cannot.
    const r = reorder(t, [...top].reverse(), B1);
    expect(r.ok).toBe(false);
    expect(deck(t).reorder).not.toBeNull();

    const reversed = [...top].reverse();
    const r2 = reorder(t, reversed);
    expect(r2.ok && r2.events.map((e) => e.type)).toEqual(["DeckReordered"]);
    expect(ids(deck(t).drawPile)).toEqual([...reversed, ...rest]);
    expect(deck(t).reorder).toBeNull();
    expect(code(t, intent("ReorderTop", { order: reversed } as never))).toBe(
      "error.no_reorder_open",
    );
  });

  test("a draw waits for the new order, then takes the new top card", () => {
    const t = prophet();
    const top = ids(deck(t).drawPile.slice(0, 10));
    const hand = deck(t).hand.length;
    draw(t);
    expect(deck(t).hand).toHaveLength(hand);
    expect(deck(t).queue).toHaveLength(1);
    ok(t, intent("ReorderTop", { order: [...top].reverse() } as never));
    expect(deck(t).hand).toHaveLength(hand + 1);
    expect(deck(t).hand.at(-1)!.id).toBe(top[9]);
  });

  test("with fewer than ten cards left, the whole pile is reordered", () => {
    const t = play({ x_curse_prophet: 1, tb_2_3_5: 6 });
    drawUntil(t, "x_curse_prophet");
    draw(t, Math.max(0, deck(t).drawPile.length - 3));
    const id = card(t, "x_curse_prophet");
    const pay = deck(t).hand.filter((c) => c.id !== id).slice(0, 2);
    ok(t, cast(id, { discard: { cardIds: ids(pay) } }));
    const n = deck(t).drawPile.length;
    expect(n).toBeLessThan(10);
    expect(deck(t).reorder).toMatchObject({ count: n });
  });

  test("seekers see neither the cards nor the order", () => {
    const t = prophet();
    const top = ids(deck(t).drawPile.slice(0, 10));
    ok(t, intent("ReorderTop", { order: [...top].reverse() } as never));
    const seen = project(t.sim as never, SEEKER);
    expect(seen.some((e) => e.type === "DeckReorderOpened")).toBe(false);
    expect(seen.some((e) => e.type === "DeckReordered")).toBe(false);
    const json = JSON.stringify(seen.map((e) => e.payload));
    for (const id of top) expect(json).not.toContain(`"${id}"`);
  });
});

describe("Curse of the Empty Mind", () => {
  const mind = () => {
    const t = play({ x_curse_empty_mind: 1, tb_2_3_5: 10, tb_4_6_10: 10 });
    drawUntil(t, "x_curse_empty_mind");
    draw(t, 3);
    const mindCard = deck(t).castNow[0]!;
    ok(t, cast(mindCard.id));
    return t;
  };
  const pick = (t: T, cardIds: readonly string[], actor = HOST) =>
    t.sim.submit(intent("SearchPick", { cardIds } as never), actor as never);

  test("casting stops draws and opens a pick of three from the draw pile", () => {
    const t = mind();
    expect(deck(t).modifiers.noMoreDraws).toBe(true);
    expect(deck(t).search).toMatchObject({ picks: 3 });
    expect(obligations(deck(t))).toContainEqual({
      kind: "empty_mind_pick",
      remaining: 3,
    });
    const offered = payloads(
      t,
      "DeckSearchOpened",
    )[0]!["cards"] as CardInstance[];
    expect(ids(offered).sort()).toEqual(ids(deck(t).drawPile).sort());
    // The list is in id order, not draw order, so it says nothing of the deck.
    const numbers = offered.map((c) => Number(c.id.split("-").at(-1)));
    expect(numbers).toEqual([...numbers].sort((a, b) => a - b));
  });

  test("three cards go to the hand, the pile is reshuffled", () => {
    const t = mind();
    const pile = deck(t).drawPile;
    const hand = deck(t).hand.length;
    const chosen = ids([pile[4]!, pile[9]!, pile[12]!]);
    expect(pick(t, chosen.slice(0, 2)).ok).toBe(false);
    expect(pick(t, [...chosen.slice(0, 2), "nope"]).ok).toBe(false);
    expect(pick(t, chosen, B1).ok).toBe(false);
    const r = pick(t, chosen);
    expect(r.ok && r.events.map((e) => e.type)).toEqual([
      "DeckSearched",
      "DrawPileReshuffled",
    ]);
    expect(deck(t).hand).toHaveLength(hand + 3);
    expect(ids(deck(t).hand.slice(-3))).toEqual(chosen);
    expect(deck(t).drawPile).toHaveLength(pile.length - 3);
    expect(ids(deck(t).drawPile).sort()).toEqual(
      ids(pile).filter((id) => !chosen.includes(id)).sort(),
    );
    expect(deck(t).search).toBeNull();
    expect(deck(t).modifiers.noMoreDraws).toBe(true);
  });

  test("a card of the hand cannot be picked", () => {
    const t = mind();
    const pile = deck(t).drawPile;
    const r = pick(t, ids([deck(t).hand[0]!, pile[1]!, pile[2]!]));
    expect(r.ok).toBe(false);
  });

  test("the next question forfeits the picks", () => {
    const t = mind();
    const hand = deck(t).hand.length;
    const pile = ids(deck(t).drawPile).sort();
    const r = ask(t);
    expect(r.ok && r.events.map((e) => e.type)).toContain("DeckSearched");
    expect(payloads(t, "DeckSearched")[0]).toMatchObject({
      lapsed: true,
      picked: [],
    });
    expect(deck(t).search).toBeNull();
    expect(deck(t).hand).toHaveLength(hand);
    expect(ids(deck(t).drawPile).sort()).toEqual(pile);
    expect(code(t, intent("SearchPick", { cardIds: [] } as never))).toBe(
      "error.no_search_open",
    );
  });

  test("an over-full hand must be cut back after the pick", () => {
    const t = toSeeking({ x_curse_empty_mind: 1, tb_2_3_5: 20 });
    drawUntil(t, "x_curse_empty_mind");
    while (deck(t).hand.length < 5) draw(t);
    ok(t, cast(deck(t).castNow[0]!.id));
    const chosen = ids(deck(t).drawPile.slice(0, 3));
    ok(t, intent("SearchPick", { cardIds: chosen } as never));
    expect(obligations(deck(t))).toContainEqual({
      kind: "reduce_hand",
      excess: deck(t).hand.length - 6,
    });
  });

  test("seekers see neither the pile nor the picks", () => {
    const t = mind();
    const pile = deck(t).drawPile;
    const chosen = ids(pile.slice(0, 3));
    ok(t, intent("SearchPick", { cardIds: chosen } as never));
    const seen = project(t.sim as never, SEEKER);
    expect(seen.some((e) => e.type === "DeckSearchOpened")).toBe(false);
    const searched = seen.find((e) => e.type === "DeckSearched")!;
    expect(Object.keys(searched.payload as object)).toEqual(["handSize"]);
    const json = JSON.stringify(seen.map((e) => e.payload));
    for (const c of pile) expect(json).not.toContain(`"${c.id}"`);
  });
});

describe("Curse of the Sniper", () => {
  const photo = [{ kind: "photo", ref: "media-1" }];
  const sniper = () => {
    const t = play({ x_curse_sniper: 1, tb_2_3_5: 20 });
    drawUntil(t, "x_curse_sniper");
    t.sim.advance(minutes(20));
    ok(t, cast(card(t, "x_curse_sniper"), { evidence: photo }));
    return t;
  };
  const instance = (t: T) => curses(t)[0]!;
  const submit = (
    t: T,
    capturedAt = t.clock.now(),
    actor = B1,
    evidence: unknown = photo,
  ) =>
    t.sim.submit(
      intent("SubmitSniperPhoto", {
        curseId: instance(t).id,
        capturedAt,
        evidence,
      } as never),
      actor as never,
    );
  const judge = (t: T, type: string, actor = HOST) =>
    t.sim.submit(
      intent(type as "ConfirmSniperPhoto", { curseId: instance(t).id }),
      actor as never,
    );

  test("a cast opens a 60 s photo window and keeps the run going", () => {
    const t = sniper();
    expect(instance(t).special).toMatchObject({
      kind: "sniper",
      photo: null,
      outcome: null,
      window: { duration: seconds(60) },
    });
    expect(run(t).phase).toBe("seeking");
  });

  test("a confirmed photo ends the run as sniped, with the clock stopped at the photo", () => {
    const t = sniper();
    t.sim.advance(seconds(40));
    const taken = t.clock.now().subtract(seconds(10));
    expect(submit(t, taken).ok).toBe(true);
    t.sim.advance(seconds(5));
    const r = judge(t, "ConfirmSniperPhoto");
    expect(r.ok && r.events.map((e) => e.type)).toEqual([
      "SniperResolved",
      "RunSniped",
      "CurseEnded",
    ]);
    const r1 = run(t);
    expect(r1.phase).toBe("settlement");
    expect(r1.endReason).toBe("sniped");
    expect(r1.stoppedAt).toEqual(taken);
    expect(instance(t).status).toBe("ended");
    // No found claim was involved.
    expect(types(t)).not.toContain("HiderFoundClaimed");

    ok(t, intent("ScoreRun"), "system");
    const score = t.sim.state.runs[0]!.scoring.score!;
    // Seeking began 20 minutes before the cast; the photo was 30 s after it.
    expect(score.hiderClock.total("second")).toBe(20 * 60 + 30);
    expect(score.total.total("second")).toBeGreaterThanOrEqual(20 * 60 + 30);
  });

  test("the scoring matches a found claim at the same moment", () => {
    const sniped = sniper();
    sniped.sim.advance(seconds(30));
    const at = sniped.clock.now();
    submit(sniped, at);
    judge(sniped, "ConfirmSniperPhoto");
    ok(sniped, intent("ScoreRun"), "system");

    const found = play({ x_curse_sniper: 1, tb_2_3_5: 20 });
    drawUntil(found, "x_curse_sniper");
    found.sim.advance(minutes(20));
    ok(found, cast(card(found, "x_curse_sniper"), { evidence: photo }));
    found.sim.advance(seconds(30));
    ok(found, intent("ClaimFound"), B1);
    ok(found, intent("ConfirmFound"), HOST);
    ok(found, intent("ScoreRun"), "system");
    const a = sniped.sim.state.runs[0]!.scoring.score!;
    const b = found.sim.state.runs[0]!.scoring.score!;
    expect(a.hiderClock).toEqual(b.hiderClock);
    expect(a.total).toEqual(b.total);
  });

  test("a photo taken before the cast or after now is clamped into the window", () => {
    const t = sniper();
    const castAt = instance(t).castAt;
    t.sim.advance(seconds(20));
    submit(t, castAt.subtract(minutes(5)));
    expect(
      (instance(t).special as { photo: { capturedAt: Temporal.Instant } })
        .photo.capturedAt,
    ).toEqual(castAt);
    judge(t, "ConfirmSniperPhoto");
    expect(run(t).stoppedAt).toEqual(castAt);
  });

  test("a rejected photo gives the hider five cards and an unlimited hand", () => {
    const t = toSeeking({ x_curse_sniper: 1, tb_2_3_5: 20 });
    drawUntil(t, "x_curse_sniper");
    const before = deck(t).hand.length - 1;
    ok(t, cast(card(t, "x_curse_sniper"), { evidence: photo }));
    expect(deck(t).unlimited).toBe(false);
    submit(t);
    const r = judge(t, "RejectSniperPhoto");
    expect(r.ok && r.events.map((e) => e.type)).toEqual([
      "SniperResolved",
      "HandLimitChanged",
      "DrawQueued",
      "CardsDrawnDirect",
      "CurseEnded",
    ]);
    expect(deck(t).unlimited).toBe(true);
    expect(deck(t).hand).toHaveLength(before + 5);
    expect(instance(t).status).toBe("ended");
    expect(run(t).phase).toBe("seeking");
  });

  test("no photo in 60 s of game clock is the same failure", () => {
    const t = sniper();
    const hand = deck(t).hand.length;
    t.sim.advance(seconds(59));
    expect(instance(t).status).toBe("active");
    t.sim.advance(seconds(1));
    expect(payloads(t, "SniperResolved")[0]).toMatchObject({
      outcome: "timeout",
      by: null,
    });
    expect(deck(t).hand).toHaveLength(hand + 5);
    expect(deck(t).unlimited).toBe(true);
    expect(run(t).phase).toBe("seeking");
  });

  test("a failed Sniper draws nothing after Empty Mind", () => {
    const t = sniper();
    ok(t, intent("SetRewardModifier", { modifier: "no_more_draws" }), "system");
    const hand = deck(t).hand.length;
    t.sim.advance(seconds(60));
    expect(deck(t).hand).toHaveLength(hand);
    expect(deck(t).unlimited).toBe(true);
  });

  test("a pause stops the window", () => {
    const t = sniper();
    t.sim.advance(seconds(30));
    ok(
      t,
      { type: "Pause", payload: { reason: "safety" }, intentId: "p1" } as never,
      B1,
    );
    t.sim.advance(minutes(30));
    expect(instance(t).status).toBe("active");
  });

  test("a hider who does not answer is taken at the claim's two minutes", () => {
    const t = sniper();
    const taken = t.clock.now();
    submit(t, taken);
    t.sim.advance(seconds(119));
    expect(run(t).phase).toBe("seeking");
    t.sim.advance(seconds(1));
    expect(run(t).phase).toBe("settlement");
    expect(run(t).endReason).toBe("sniped");
    expect(run(t).stoppedAt).toEqual(taken);
    expect(payloads(t, "SniperResolved")[0]).toMatchObject({
      outcome: "caught",
      by: null,
    });
  });

  test("outage grace moves the photo window and the verdict deadline", () => {
    const t = sniper();
    const castAt = instance(t).castAt;
    t.clock.set(castAt.add(seconds(90)));
    const events = ok(
      t,
      outageGraceIntent({ from: castAt.add(seconds(30)), to: t.clock.now() }),
      "system",
    );
    expect(events).toContain("SniperDeadlineExtended");
    expect(instance(t).status).toBe("active");
    expect(submit(t).ok).toBe(true);
    const sent = t.clock.now();
    t.clock.set(sent.add(minutes(5)));
    const later = ok(
      t,
      outageGraceIntent({ from: sent.add(seconds(60)), to: t.clock.now() }),
      "system",
    );
    expect(later).toContain("SniperDeadlineExtended");
    expect(run(t).phase).toBe("seeking");
  });

  test("who may do what", () => {
    const t = sniper();
    expect(submit(t, t.clock.now(), HOST).ok).toBe(false);
    expect(submit(t, t.clock.now(), B1, []).ok).toBe(false);
    expect(code(
      t,
      intent("ConfirmSniperPhoto", {
        curseId: instance(t).id,
      } as never),
    )).toBe("error.sniper_no_photo");
    expect(submit(t).ok).toBe(true);
    // One photo only; the seekers cannot judge their own.
    expect(submit(t).ok).toBe(false);
    expect(judge(t, "ConfirmSniperPhoto", B1).ok).toBe(false);
    expect(judge(t, "ConfirmSniperPhoto").ok).toBe(true);
  });

  test("everyone sees the photo and the verdict", () => {
    const t = sniper();
    submit(t);
    judge(t, "RejectSniperPhoto");
    const seen = project(t.sim as never, SEEKER).map((e) => e.type);
    expect(seen).toContain("SniperPhotoSubmitted");
    expect(seen).toContain("SniperResolved");
  });
});
