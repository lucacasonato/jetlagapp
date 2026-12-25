// Expansion edge cases of 01 §10 (RULES-15). The map of E-numbers to tests is
// at the top of `edge-cases.test.ts`; the cases below are the ones that had no
// scenario test of their own.
import { minutes, seconds } from "@jetlag/time";
import { describe, expect, test } from "vitest";
import type { CardId } from "./deck/state.ts";
import {
  A2,
  B1,
  B2,
  C1,
  card,
  code,
  curses,
  deck,
  drawAll,
  eventsOf,
  HOST,
  intent,
  ok,
  run,
  type T,
  toSeeking,
} from "./curses/scenario.ts";
import * as cs from "./corrections/scenario.ts";
import { runHiderClock } from "./run/machine.ts";
import { fixAt, HIDER, NEAR, project } from "./questions/scenario.ts";
import type { Viewer } from "./visibility.ts";

const SEEKER: Viewer = { class: "seeker_side" };

const cast = (cardId: string, extra: Record<string, unknown> = {}) =>
  intent("CastCurse", { cardId, ...extra } as never);

/** The hand is unlimited, and every card of the deck is in it. */
const play = (
  counts: Record<string, number>,
  options: Parameters<typeof toSeeking>[1] = {},
) => {
  const t = toSeeking(counts, options);
  drawAll(t);
  return t;
};

/**
 * Puts these cards in the hand and the top of the draw pile, in this order.
 * The hand limit is lifted. The ids are fresh, so a test can name a card by
 * its position.
 */
function stack(t: T, hand: readonly string[], pile: readonly string[]) {
  const make = (prefix: string, defIds: readonly string[]) =>
    defIds.map((defId, i) => ({ id: `${prefix}-${i + 1}` as CardId, defId }));
  const id = run(t).id;
  t.sim.state = {
    ...t.sim.state,
    runs: t.sim.state.runs.map((r) =>
      r.id === id
        ? {
          ...r,
          deck: {
            ...r.deck,
            hand: make("h", hand),
            drawPile: make("p", pile),
            discardPile: [],
            unlimited: true,
          },
        }
        : r
    ),
  };
}

const handDefs = (t: T) => deck(t).hand.map((c) => c.defId);
const instance = (t: T, n = 0) => curses(t)[n]!;
const lastQuestion = (t: T) => run(t).questions.at(-1)!;

function ask(
  t: T,
  catalogId = "radar.r1",
  extra: Record<string, unknown> = {},
) {
  return t.sim.submit(
    intent("AskQuestion", {
      catalogId,
      askFix: fixAt(t.clock.now(), NEAR),
      manualPin: false,
      hiderFix: fixAt(t.clock.now(), HIDER),
      ...extra,
    } as never),
    B1 as never,
  );
}
const askOk = (t: T, catalogId = "radar.r1", extra = {}) => {
  const r = ask(t, catalogId, extra);
  if (!r.ok) throw new Error(`ask rejected: ${r.error.code}`);
  return r.events.map((e) => e.type);
};
const askCode = (t: T, catalogId = "radar.r1") => {
  const r = ask(t, catalogId);
  if (r.ok) throw new Error("expected a rejection");
  return r.error.code;
};
const send = (t: T, how: Record<string, unknown> = {}) =>
  t.sim.submit(
    intent("SendAnswer", {
      questionId: lastQuestion(t).id,
      how: "computed",
      answerFix: fixAt(t.clock.now(), HIDER),
      ...how,
    } as never),
    HOST as never,
  );
const answer = (t: T, how: Record<string, unknown> = {}) => {
  const r = send(t, how);
  if (!r.ok) throw new Error(`send rejected: ${r.error.code}`);
  return r.events.map((e) => e.type);
};

/** Resolves the open draw offer, keeping the cards at these positions. */
function pickOffer(t: T, keep: readonly number[] = [0]) {
  const offer = deck(t).offer!;
  ok(
    t,
    intent("ResolveDrawOffer", {
      offerId: offer.id,
      keep: keep.map((i) => offer.revealed[i]!.id),
    } as never),
  );
}

const grant = (t: T, draw: number, keep: number | "all") =>
  ok(
    t,
    intent("GrantDraw", {
      source: { kind: "powerup", cardId: "x" },
      draw,
      keep,
    } as never),
    "system",
  );

// ---------------------------------------------------------------------------

describe("E-10 Curse of the Rewind keeps the last ask location", () => {
  const rewind = () => {
    const t = play({ x_curse_rewind: 1, veto: 1 });
    return t;
  };

  test("every question keeps its location, a vetoed one too, and the port gets the last", () => {
    const t = rewind();
    askOk(t, "radar.r1");
    ok(
      t,
      intent("PlayVeto", {
        cardId: card(t, "veto"),
        questionId: lastQuestion(t).id,
      } as never),
    );
    expect(lastQuestion(t).outcome).toBe("vetoed");
    expect(lastQuestion(t).askLocation).toMatchObject(NEAR);
    ok(t, cast(card(t, "x_curse_rewind")));
    askOk(t, "radar.r2");
    const request = t.conditions.constraintRequests.at(-1)!;
    expect(request.constraint).toBe("rewind_ask_from_last_place");
    expect(request.reference).toMatchObject(NEAR);
  });

  test("a pin dropped by hand is judged as a pin and flagged on the question", () => {
    const t = rewind();
    askOk(t, "radar.r1");
    answer(t);
    ok(t, cast(card(t, "x_curse_rewind")));
    askOk(t, "radar.r2", { manualPin: true });
    expect(t.conditions.constraintRequests.at(-1)!.manual).toBe(true);
    expect(lastQuestion(t).askLocationManual).toBe(true);
  });

  test("with nothing asked yet there is no place to return to", () => {
    const t = rewind();
    ok(t, cast(card(t, "x_curse_rewind")));
    askOk(t, "radar.r1");
    expect(t.conditions.constraintRequests).toHaveLength(0);
  });
});

describe("E-15 a Nothing card cannot pay for a discard cost", () => {
  const prophet = (tbs: number) => {
    const t = play({ x_curse_prophet: 1, x_nothing: 2, tb_2_3_5: tbs });
    const nothing = deck(t).hand.filter((c) => c.defId === "x_nothing")
      .map((c) => c.id);
    return { t, nothing };
  };

  test("two Nothing cards and one other card cannot make two discards", () => {
    const { t, nothing } = prophet(1);
    const c = card(t, "x_curse_prophet");
    const bonus = card(t, "tb_2_3_5");
    expect(code(t, cast(c, { discard: { cardIds: nothing } }))).toBe(
      "error.curse_discard_ineligible",
    );
    expect(
      code(t, cast(c, { discard: { cardIds: [nothing[0]!, bonus] } })),
    ).toBe("error.curse_discard_ineligible");
    // The hand is as it was: nothing was spent.
    expect(handDefs(t)).toHaveLength(4);
    expect(instance(t, 0)).toBeUndefined;
  });

  test("with two other cards the curse is cast", () => {
    const { t } = prophet(2);
    const bonuses = deck(t).hand.filter((c) => c.defId === "tb_2_3_5")
      .map((c) => c.id);
    ok(
      t,
      cast(card(t, "x_curse_prophet"), { discard: { cardIds: bonuses } }),
    );
    expect(handDefs(t)).toEqual(["x_nothing", "x_nothing"]);
  });
});

describe("E-21 Empty Mind in the middle of a reward", () => {
  test("a multi-step reward: the steps after the pick draw nothing", () => {
    const t = toSeeking({ tb_2_3_5: 1 });
    stack(t, [], [
      "tb_2_3_5",
      "tb_2_3_5",
      "x_curse_empty_mind",
      "tb_4_6_10",
      "tb_6_9_15",
      "tb_2_3_5",
      "tb_2_3_5",
      "tb_2_3_5",
    ]);
    askOk(t, "radar.r1");
    answer(t);
    pickOffer(t);
    // The same question again: two steps.
    askOk(t, "radar.r1");
    answer(t);
    expect(deck(t).offer!.sequenceLength).toBe(2);
    expect(deck(t).queue).toHaveLength(1);
    pickOffer(t, [0]);
    expect(deck(t).castNow.map((c) => c.defId)).toEqual(["x_curse_empty_mind"]);
    ok(t, cast(deck(t).castNow[0]!.id));
    // The second step is gone and nothing was drawn for it.
    expect(deck(t).queue).toHaveLength(0);
    expect(deck(t).offer).toBeNull();
    expect(deck(t).modifiers.noMoreDraws).toBe(true);
    expect(deck(t).search).toMatchObject({ picks: 3 });
    expect(eventsOf(t, "DrawOfferCreated")).toHaveLength(2);
  });

  test("with the Chalice active it is cast at once, and the chalice draws nothing more", () => {
    const t = toSeeking({ tb_2_3_5: 1 });
    stack(
      t,
      ["curse_overflowing_chalice", "tb_2_3_5"],
      [
        "x_curse_empty_mind",
        "tb_4_6_10",
        "tb_2_3_5",
        "tb_2_3_5",
        "tb_2_3_5",
        "tb_2_3_5",
        "tb_2_3_5",
      ],
    );
    ok(
      t,
      cast(deck(t).hand[0]!.id, {
        discard: { cardIds: [deck(t).hand[1]!.id] },
      }),
    );
    expect(deck(t).modifiers.chaliceCharges).toBeGreaterThan(0);
    grant(t, 2, 1);
    pickOffer(t, [0]);
    ok(t, cast(deck(t).castNow[0]!.id));
    expect(deck(t).modifiers.noMoreDraws).toBe(true);
    // The next reward is nothing at all, charges or not.
    const before = deck(t).hand.length;
    ok(
      t,
      intent("SearchPick", {
        cardIds: deck(t).drawPile.slice(0, 3).map((c) => c.id),
      } as never),
    );
    askOk(t, "radar.r1");
    answer(t);
    expect(deck(t).offer).toBeNull();
    expect(deck(t).hand.length).toBe(before + 3);
  });
});

describe("E-22 Empty Mind through Discard 1 Draw 2", () => {
  test("both cards are drawn together, so the other card is kept", () => {
    const t = toSeeking({ tb_2_3_5: 1 });
    stack(
      t,
      ["discard1_draw2", "tb_2_3_5"],
      ["x_curse_empty_mind", "tb_4_6_10", "tb_2_3_5", "tb_6_9_15"],
    );
    ok(
      t,
      intent("PlayDrawPowerup", {
        cardId: deck(t).hand[0]!.id,
        discardIds: [deck(t).hand[1]!.id],
      } as never),
    );
    expect(handDefs(t)).toEqual(["tb_4_6_10"]);
    expect(deck(t).castNow.map((c) => c.defId)).toEqual(["x_curse_empty_mind"]);
  });

  test("it is cast at once with three picks; it cannot draw from then on", () => {
    const t = toSeeking({ tb_2_3_5: 1 });
    stack(
      t,
      ["discard1_draw2", "tb_2_3_5"],
      ["x_curse_empty_mind", "tb_4_6_10", "tb_2_3_5", "tb_6_9_15", "tb_2_3_5"],
    );
    ok(
      t,
      intent("PlayDrawPowerup", {
        cardId: deck(t).hand[0]!.id,
        discardIds: [deck(t).hand[1]!.id],
      } as never),
    );
    expect(deck(t).modifiers.noMoreDraws).toBe(false);
    ok(t, cast(deck(t).castNow[0]!.id));
    expect(deck(t).modifiers.noMoreDraws).toBe(true);
    expect(deck(t).search).toMatchObject({ picks: 3 });
    // The pick of three is no draw; a question reward is.
    ok(
      t,
      intent("SearchPick", {
        cardIds: deck(t).drawPile.map((c) => c.id),
      } as never),
    );
    askOk(t, "radar.r1");
    answer(t);
    expect(deck(t).offer).toBeNull();
    expect(handDefs(t)).toHaveLength(4);
  });
});

describe("E-23 Soothsayer with a repeated question", () => {
  test("triple of a x2 reward is six draw-keeps, one after the other", () => {
    const t = toSeeking({ tb_2_3_5: 1 });
    stack(
      t,
      ["x_curse_soothsayer", "curse_right_turn"],
      Array.from({ length: 20 }, () => "tb_2_3_5"),
    );
    askOk(t, "radar.r1");
    answer(t);
    pickOffer(t);
    ok(
      t,
      cast(deck(t).hand[0]!.id, {
        discard: { cardIds: [deck(t).hand[1]!.id] },
      }),
    );
    ok(
      t,
      intent("PredictQuestion", {
        curseId: instance(t).id,
        catalogId: "radar.r1",
      } as never),
    );
    askOk(t, "radar.r1");
    answer(t);
    expect(lastQuestion(t).repetition).toBe(2);
    const planned = eventsOf(t, "RewardPlanned").at(-1)!.payload as unknown as {
      steps: { sequenceIndex: number; sequenceLength: number }[];
    };
    expect(planned.steps).toHaveLength(6);
    expect(planned.steps.map((s) => s.sequenceIndex)).toEqual([
      1,
      2,
      3,
      4,
      5,
      6,
    ]);
    const before = deck(t).hand.length;
    for (let i = 1; i <= 6; i++) {
      expect(deck(t).offer!.sequenceIndex).toBe(i);
      expect(deck(t).offer!.sequenceLength).toBe(6);
      pickOffer(t);
    }
    expect(deck(t).offer).toBeNull();
    expect(deck(t).hand.length).toBe(before + 6);
  });
});

describe("E-24 Empty Mind chosen while the curse lock is held", () => {
  test("it cannot be kept; it goes to the discard pile with the unkept cards", () => {
    const t = toSeeking({ tb_2_3_5: 1 });
    stack(t, ["curse_zoologist"], [
      "x_curse_empty_mind",
      "tb_2_3_5",
      "tb_4_6_10",
    ]);
    ok(
      t,
      cast(deck(t).hand[0]!.id, {
        evidence: [{ kind: "photo", ref: "m" }],
        record: "bird",
      }),
    );
    expect(instance(t).gate!.status).toBe("open");
    grant(t, 2, 1);
    const offer = deck(t).offer!;
    const mind = offer.revealed.find((c) => c.defId === "x_curse_empty_mind")!;
    const other = offer.revealed.find((c) => c.id !== mind.id)!;
    expect(
      code(
        t,
        intent("ResolveDrawOffer", {
          offerId: offer.id,
          keep: [mind.id],
        } as never),
      ),
    ).toBe("error.cast_blocked_by_lock");
    ok(
      t,
      intent("ResolveDrawOffer", {
        offerId: offer.id,
        keep: [other.id],
      } as never),
    );
    expect(deck(t).castNow).toHaveLength(0);
    expect(deck(t).discardPile.map((c) => c.id)).toContain(mind.id);
    expect(handDefs(t)).toContain(other.defId);
  });
});

describe("E-26 Gilded Inquiry and Impressionable Consumer together", () => {
  test("both costs fall on the same next question", () => {
    const t = toSeeking({ tb_2_3_5: 1 });
    stack(
      t,
      ["x_curse_gilded_inquiry", "curse_impressionable_consumer"],
      Array.from({ length: 12 }, () => "tb_2_3_5"),
    );
    ok(
      t,
      cast(deck(t).hand[0]!.id, { secret: "radar.r3" }),
    );
    ok(t, cast(deck(t).hand[0]!.id));
    expect(curses(t).map((c) => c.forfeit)).toEqual(["pending", "pending"]);
    // The consumer holds the seekers until they visit the advertised place.
    const gate = {
      curseId: instance(t, 1).id,
      evidence: [{ kind: "photo", ref: "m" }],
    };
    ok(t, intent("ClaimCurseClear", gate as never), B1);
    ok(t, intent("ConfirmCurseClear", { curseId: gate.curseId } as never));
    askOk(t, "radar.r1");
    answer(t);
    // No reward, and both costs are used up by the one question.
    expect(deck(t).offer).toBeNull();
    expect(curses(t).map((c) => c.forfeit)).toEqual(["used", "used"]);
    // The question after it pays as usual.
    askOk(t, "radar.r2");
    answer(t);
    expect(deck(t).offer).not.toBeNull();
  });
});

describe("E-31 Long Shot freeze while the seekers are on a train", () => {
  test("it runs from the wrong guess, not from stepping off", () => {
    const t = play({ x_curse_long_shot: 1 });
    ok(t, cast(card(t, "x_curse_long_shot")));
    t.geo.transit = { onMovingTransit: true, routePattern: "route-1" };
    t.sim.advance(minutes(2));
    const guessAt = t.clock.now();
    ok(
      t,
      intent("GuessLongShotStation", {
        curseId: instance(t).id,
        stationId: "s2",
      } as never),
      B1,
    );
    const gate = instance(t).gate!;
    // No questions and no transit: the seekers get off at the next stop.
    expect(gate.blocks).toEqual(["questions", "transit"]);
    expect(instance(t).autoClear!.startedAt.equals(guessAt)).toBe(true);
    expect(instance(t).autoClear!.duration).toEqual(minutes(18));
    // Still on the train: the clock does not wait for them.
    t.sim.advance(minutes(17));
    expect(askCode(t)).toBe("error.curse_gate_open");
    t.sim.advance(minutes(1));
    expect(instance(t).status).toBe("ended");
    expect(t.geo.transit.onMovingTransit).toBe(true);
  });
});

describe("E-38 a pause during the Sniper's 60 seconds", () => {
  test("the remaining seconds freeze, and the pause is in the audit with who asked", () => {
    const t = play({ x_curse_sniper: 1 });
    ok(
      t,
      cast(card(t, "x_curse_sniper"), {
        evidence: [{ kind: "photo", ref: "m" }],
      }),
    );
    t.sim.advance(seconds(20));
    ok(t, intent("Pause", { reason: "safety" }), B1);
    t.sim.advance(minutes(30));
    // 40 s were left when the pause began, and still are.
    expect(instance(t).special).toMatchObject({
      kind: "sniper",
      outcome: null,
    });
    ok(t, intent("ApproveResume"), B1);
    ok(t, intent("ApproveResume"), HOST);
    t.sim.advance(seconds(39));
    expect(instance(t).special).toMatchObject({ outcome: null });
    t.sim.advance(seconds(1));
    expect(instance(t).special).toMatchObject({ outcome: "timeout" });
    // The seeker who paused and the reason are in the log.
    const paused = eventsOf(t, "GamePaused").at(-1)!;
    expect(paused.actor).toBe(B1);
    expect(paused.payload).toMatchObject({ reason: "safety" });
  });
});

describe("E-45 a second Seventh Seal award", () => {
  test("is the hider clock at its own cast, and the first award is not counted again", () => {
    const t = play({ x_curse_seventh_seal: 1 });
    t.sim.advance(minutes(10));
    ok(t, cast(card(t, "x_curse_seventh_seal")));
    expect(run(t).scoring.awards.map((a) => a.amount.total("minute"))).toEqual(
      [10],
    );
    // A Duplicate that copied it would cast it again at this later time.
    t.sim.advance(minutes(20));
    ok(
      t,
      intent("AwardBonus", {
        source: { kind: "seventh_seal", curseId: "copy" },
        amount: runHiderClock(t.sim.state, run(t), t.clock.now()),
      } as never),
      "system",
    );
    expect(run(t).scoring.awards.map((a) => a.amount.total("minute"))).toEqual(
      [10, 30],
    );
    // 30 minutes of hiding, plus 10 and 30 from the seal: B = 70, no more.
    ok(t, intent("ClaimFound"), B1);
    ok(t, intent("ConfirmFound"), HOST);
    ok(t, intent("ScoreRun"), "system");
    const score = t.sim.state.runs[0]!.scoring.score!;
    expect(score.hiderClock.total("minute")).toBe(30);
    expect(score.seventhSeal.total("minute")).toBe(40);
    expect(score.base.total("minute")).toBe(70);
  });
});

describe("E-51 Trickster and an answer that is null or not within reach", () => {
  const trickster = () => {
    const t = play({ x_curse_trickster: 1, curse_right_turn: 1 }, {
      size: "M",
    });
    ok(
      t,
      cast(card(t, "x_curse_trickster"), {
        discard: { cardIds: [card(t, "curse_right_turn")] },
      }),
    );
    return t;
  };

  test("the hider may name a feature instead, and the seekers see a computed answer", () => {
    const t = trickster();
    t.geo.forced.set("tentacle.museums", { kind: "not_within_reach" });
    t.geo.features.set("museum", new Set(["museum-1"]));
    askOk(t, "tentacle.museums");
    const marked = eventsOf(t, "QuestionAsked").at(-1)!.payload as {
      tricksterWindow: string | null;
    };
    expect(marked.tricksterWindow).toBe(instance(t).id);
    answer(t, {
      how: "override",
      answer: { kind: "place", featureId: "museum-1" },
    });
    const seen = project(t.sim as never, SEEKER);
    const sent = seen.find((e) => e.type === "QuestionAnswered")!;
    expect(sent.payload).toMatchObject({
      answer: { kind: "place", featureId: "museum-1" },
      publicProvenance: "computed",
    });
    // Nothing else tells a lie from the truth.
    expect(seen.some((e) => e.type === "TricksterLieUsed")).toBe(false);
    expect(JSON.stringify(seen.map((e) => e.payload))).not.toContain(
      "trickster_override",
    );
  });

  test("a feature the map does not have is refused", () => {
    const t = trickster();
    t.geo.forced.set("tentacle.museums", { kind: "null" });
    askOk(t, "tentacle.museums");
    const r = send(t, {
      how: "override",
      answer: { kind: "place", featureId: "nowhere" },
    });
    expect(!r.ok && r.error.code).toBe("error.unknown_feature");
  });
});

describe("E-52 Trickster lie used, then the question is corrected", () => {
  test("the correction replaces the answer; the lie stays used", () => {
    const t = cs.toSeeking({
      x_curse_trickster: 1,
      curse_right_turn: 1,
      tb_2_3_5: 6,
    });
    cs.ok(
      t,
      intent("ChangeHandLimit", { unlimited: true, cause: "test" }),
      "system",
    );
    cs.ok(
      t,
      intent("GrantDraw", {
        source: { kind: "powerup", cardId: "x" },
        draw: 8,
        keep: "all",
      } as never),
      "system",
    );
    const held = (defId: string) =>
      cs.run(t).deck.hand.find((c) => c.defId === defId)!.id;
    const trickster = () => cs.run(t).curses.instances[0]!;
    cs.ok(
      t,
      cast(held("x_curse_trickster"), {
        discard: { cardIds: [held("curse_right_turn")] },
      }),
    );
    const csAsk = (catalogId: string) =>
      cs.ok(
        t,
        intent("AskQuestion", {
          catalogId,
          askFix: fixAt(t.clock.now(), NEAR),
          manualPin: false,
          hiderFix: fixAt(t.clock.now(), HIDER),
        } as never),
        B1,
      );
    const csSend = (how: Record<string, unknown>) =>
      t.sim.submit(
        intent("SendAnswer", {
          questionId: cs.run(t).questions.at(-1)!.id,
          how: "computed",
          answerFix: fixAt(t.clock.now(), HIDER),
          ...how,
        } as never),
        HOST as never,
      );
    csAsk("radar.r1");
    expect(csSend({ how: "override", answer: { kind: "no" } }).ok).toBe(true);
    const lied = cs.run(t).questions.at(-1)!;
    expect(lied.answer!.answer).toEqual({ kind: "no" });
    expect((trickster().special as { used: boolean }).used).toBe(true);

    cs.ok(
      t,
      intent("ProposeCorrection", {
        change: {
          kind: "fix_answer",
          questionId: lied.id,
          answer: { kind: "yes" },
          // The seekers see a computed answer; only a wrong input corrects one.
          wrongInputFix: true,
        },
        reason: "the hider lied",
      } as never),
      B1,
    );
    for (const who of [C1, HOST, A2, B2]) {
      if (cs.eventsOf(t, "CorrectionApplied").length > 0) break;
      cs.ok(
        t,
        intent("ApproveCorrection", { correctionId: "correction-1" } as never),
        who,
      );
    }
    expect(cs.eventsOf(t, "CorrectionApplied")).toHaveLength(1);
    // The sent answer is the corrected one.
    const after = cs.run(t).questions.find((q) => q.id === lied.id)!;
    expect(after.answer!.answer).toEqual({ kind: "yes" });
    // The lie happened: the allowance is not given back.
    expect((trickster().special as { used: boolean }).used).toBe(true);
    csAsk("radar.r2");
    const second = csSend({ how: "override", answer: { kind: "yes" } });
    expect(!second.ok && second.error.code).toBe(
      "error.answer_must_match_computation",
    );
    // The audit keeps both: the lie, and what replaced it.
    expect(cs.eventsOf(t, "TricksterLieUsed")).toHaveLength(1);
    expect(
      cs.eventsOf(t, "QuestionAnswered").filter((e) =>
        e.payload.questionId === lied.id
      ).length,
    ).toBeGreaterThanOrEqual(1);
  });
});

describe("E-27 Freewheeler and Urban Explorer", () => {
  const both = () => {
    const t = play({
      x_curse_freewheeler: 1,
      curse_urban_explorer: 1,
      tb_2_3_5: 4,
    });
    const bonuses = deck(t).hand.filter((c) => c.defId === "tb_2_3_5")
      .map((c) => c.id);
    return { t, bonuses };
  };

  test("the second of the two cannot be cast while the first is active", () => {
    const { t, bonuses } = both();
    ok(
      t,
      cast(card(t, "curse_urban_explorer"), {
        discard: { cardIds: bonuses.slice(0, 2) },
      }),
    );
    expect(code(t, cast(card(t, "x_curse_freewheeler")))).toBe(
      "error.curse_conflict",
    );
  });

  test("the other way round too, once the lock does not stop it first", () => {
    const t = toSeeking(
      { x_curse_freewheeler: 1, curse_urban_explorer: 1, tb_2_3_5: 4 },
      { settings: { curseLock: "gating_only" } },
    );
    drawAll(t);
    ok(t, cast(card(t, "x_curse_freewheeler")));
    expect(
      code(
        t,
        cast(card(t, "curse_urban_explorer"), {
          discard: {
            cardIds: [card(t, "tb_2_3_5"), card(t, "tb_2_3_5", 1)],
          },
        }),
      ),
    ).toBe("error.curse_conflict");
  });

  test("if a correction brings them together, the Freewheeler stops asking the impossible", () => {
    const { t, bonuses } = both();
    ok(t, cast(card(t, "x_curse_freewheeler")));
    t.conditions.constraints.set("ask_on_moving_transit", {
      check: "classifier",
      hint: "off_transit",
    });
    expect(askCode(t)).toBe("error.curse_constraint_unmet");
    // An Urban Explorer that was cast first and came back by a correction.
    ok(t, intent("DiscardCards", { cardIds: bonuses } as never));
    const explorer = {
      ...instance(t),
      id: "run-1-curse-2" as never,
      defId: "curse_urban_explorer" as never,
      constraint: null,
      gate: null,
      rest: { kind: "no_ask_on_transit" as const },
    };
    const id = run(t).id;
    t.sim.state = {
      ...t.sim.state,
      runs: t.sim.state.runs.map((r) =>
        r.id === id
          ? {
            ...r,
            curses: {
              ...r.curses,
              instances: [...r.curses.instances, explorer],
            },
          }
          : r
      ),
    };
    askOk(t);
  });
});
