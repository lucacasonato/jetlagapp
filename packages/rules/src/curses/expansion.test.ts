// Expansion curses with rules of their own (RULES-11b): Trickster, Void,
// Chasm, Gilded Inquiry, Soothsayer, Tiny and Prosperous Home, Seventh Seal,
// Untethered Spirit, Long Shot, Post Office and the computed next-question
// constraints (01 §4.8, §5.5.2, §10).
import { minutes } from "@jetlag/time";
import { describe, expect, test } from "vitest";
import { gameVisibility } from "../events.ts";
import { fixAt, HIDER, NEAR, project } from "../questions/scenario.ts";
import { Rng } from "../rng.ts";
import { seventhSealTotal, tinyHomeBonus } from "../score/score.ts";
import { outageGraceIntent, type PlayIntent } from "../run/state.ts";
import { NO_REVEALS, type Viewer } from "../visibility.ts";
import { cardDef } from "../catalog/all-cards.ts";
import { FAIL } from "./fake-conditions.ts";
import {
  B1,
  B2,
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
} from "./scenario.ts";

const SEEKER: Viewer = { class: "seeker_side" };
const HIDER_TEAM: Viewer = { class: "hider_team" };

const cast = (cardId: string, extra: Record<string, unknown> = {}) =>
  intent("CastCurse", { cardId, ...extra } as never);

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
const lastQuestion = (t: T) => run(t).questions.at(-1)!;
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
const override = (t: T, kind: string) =>
  send(t, { how: "override", answer: { kind } });

const play = (counts: Record<string, number>, o = {}) => {
  const t = toSeeking(counts, o);
  drawAll(t);
  return t;
};
const instance = (t: T, n = 0) => curses(t)[n]!;
const payloads = (t: T, type: string) =>
  eventsOf(t, type).map((e) => e.payload as Record<string, unknown>);

const seeker = (t: T, revealed = false) =>
  project(t.sim as never, SEEKER, revealed).map((e) => e.type);

// ---------------------------------------------------------------------------

describe("Curse of the Trickster", () => {
  const trickster = (o = {}) => {
    const t = play({ x_curse_trickster: 1, curse_right_turn: 1 }, o);
    ok(
      t,
      cast(card(t, "x_curse_trickster"), {
        discard: { cardIds: [card(t, "curse_right_turn")] },
      }),
    );
    return t;
  };

  test("the next three questions are in the window, and the marker is the same for each", () => {
    const t = trickster();
    const id = instance(t).id;
    expect(instance(t).special).toMatchObject({
      kind: "lie_allowance",
      remaining: 3,
      used: false,
    });
    for (const q of ["radar.r1", "radar.r2", "radar.r3"]) {
      askOk(t, q);
      expect(lastQuestion(t).tricksterWindow).toBe(id);
      answer(t);
    }
    askOk(t, "radar.r4");
    expect(lastQuestion(t).tricksterWindow).toBeNull();
    // The curse ended with the third answer, lie used or not.
    expect(instance(t).status).toBe("ended");
    expect(instance(t).endReason).toBe("counter_exhausted");
    expect(deck(t).inPlay.map((c) => c.defId)).not.toContain(
      "x_curse_trickster",
    );
  });

  test("the hider overrides one answer, publicly it looks like a computed one", () => {
    const t = trickster();
    askOk(t, "radar.r1");
    const events = override(t, "no");
    expect(events.ok && events.events.map((e) => e.type)).toEqual([
      "AnswerComputed",
      "QuestionAnswered",
      "QuestionAnswerProvenance",
      "QuestionRewardEarned",
      "TricksterLieUsed",
      "RewardPlanned",
      "DiscardPileReshuffled",
      "CardsDrawnDirect",
      "QuestionClosed",
    ]);
    expect(payloads(t, "QuestionAnswered")[0]).toMatchObject({
      answer: { kind: "no" },
      publicProvenance: "computed",
    });
    expect(payloads(t, "QuestionAnswerProvenance")[0]).toMatchObject({
      provenance: "trickster_override",
      computedAnswer: { kind: "yes" },
      tricksterInstance: instance(t).id,
    });
    expect(instance(t).special).toMatchObject({ used: true });
    // One lie per Trickster; the reward is the normal one.
    askOk(t, "radar.r2");
    const second = override(t, "no");
    expect(second.ok).toBe(false);
    expect(!second.ok && second.error.code).toBe(
      "error.answer_must_match_computation",
    );
    expect(payloads(t, "QuestionRewardEarned")[0]).toMatchObject({
      soothsayerFactor: 1,
    });
  });

  test("no override without a Trickster, or after its window", () => {
    const none = play({ tb_2_3_5: 2 });
    askOk(none);
    const r = override(none, "no");
    expect(!r.ok && r.error.code).toBe("error.answer_must_match_computation");

    const t = trickster();
    for (const q of ["radar.r1", "radar.r2", "radar.r3"]) {
      askOk(t, q);
      answer(t);
    }
    askOk(t, "radar.r4");
    expect(override(t, "no").ok).toBe(false);
  });

  test("seekers see the same stream for a lie and for the truth, and the lie at run end", () => {
    const lie = trickster();
    askOk(lie);
    expect(override(lie, "no").ok).toBe(true);
    const truth = trickster();
    askOk(truth);
    answer(truth);
    // Same event types, same public provenance: the marker carries nothing.
    expect(seeker(lie)).toEqual(seeker(truth));
    const shape = (t: T) =>
      project(t.sim as never, SEEKER).filter((e) =>
        e.type === "QuestionAnswered"
      )
        .map((e) => ({
          ...(e.payload as object),
          answer: undefined,
          receivedAt: undefined,
        }));
    expect(shape(lie)).toEqual(shape(truth));
    expect(seeker(lie)).not.toContain("TricksterLieUsed");
    expect(seeker(lie)).not.toContain("QuestionAnswerProvenance");
    expect(seeker(lie, true)).toContain("TricksterLieUsed");
    expect(seeker(lie, true)).toContain("QuestionAnswerProvenance");
    expect(seeker(truth, true)).not.toContain("TricksterLieUsed");
  });

  test("a randomized-away original and its replacement are one question (§4.8)", () => {
    const t = trickster();
    askOk(t, "radar.r1");
    const r = t.sim.submit(
      intent("ApplyRandomize", {
        questionId: lastQuestion(t).id,
        via: "card",
        cardId: "card-x",
        pick: "radar.r5",
        hiderFix: fixAt(t.clock.now(), HIDER),
      } as never),
      "system",
    );
    expect(r.ok).toBe(true);
    expect(lastQuestion(t).replacedQuestionId).not.toBeNull();
    expect(lastQuestion(t).tricksterWindow).toBe(instance(t).id);
    expect(instance(t).special).toMatchObject({ remaining: 2 });
    // The replacement may carry the lie.
    expect(override(t, "no").ok).toBe(true);
  });
});

// ---------------------------------------------------------------------------

/** The die faces that the curse `curseId` will roll with `seedByte`. */
const faces = (seedByte: number, curseId: string, n: number) => {
  const rng = new Rng(new Uint8Array(32).fill(seedByte));
  return Array.from(
    { length: n },
    (_, i) => rng.stream(`curse-dice/run-1/${curseId}`, i).die(6),
  );
};
const seedWhere = (curseId: string, ok: (f: number[]) => boolean, n = 3) => {
  for (let s = 0; s < 256; s++) if (ok(faces(s, curseId, n))) return s;
  throw new Error("no seed");
};

describe("Curse of the Void", () => {
  const void_ = (curseSeed: number) => {
    const t = play({ x_curse_void: 1, veto: 1 }, { curseSeed });
    ok(
      t,
      cast(card(t, "x_curse_void"), {
        discard: { cardIds: [card(t, "veto")] },
      }),
    );
    return t;
  };

  test("a die for each of the next three questions: 1-4 vetoes, 5-6 does not", () => {
    // Veto, no veto, veto.
    const seed = seedWhere(
      "run-1-curse-1",
      (f) => f[0]! <= 4 && f[1]! >= 5 && f[2]! <= 4,
    );
    const t = void_(seed);
    const f = faces(seed, "run-1-curse-1", 3);

    expect(askOk(t, "radar.r1")).toEqual([
      "QuestionAsked",
      "QuestionAutoResolved",
      "CurseWindowAdvanced",
    ]);
    expect(lastQuestion(t)).toMatchObject({
      status: "closed",
      outcome: "auto_vetoed",
    });
    expect(askOk(t, "radar.r2")).toContain("AnswerComputed");
    expect(lastQuestion(t).status).toBe("pending");
    answer(t);
    askOk(t, "radar.r3");
    expect(lastQuestion(t).outcome).toBe("auto_vetoed");

    expect(payloads(t, "CurseWindowAdvanced").map((p) => p["roll"])).toEqual([
      { face: f[0], effect: "veto" },
      { face: f[1], effect: "none" },
      { face: f[2], effect: "veto" },
    ]);
    expect(instance(t).status).toBe("ended");
    // The fourth is not rolled.
    expect(askOk(t, "radar.r4")).toContain("AnswerComputed");
    // Counted as asked: vetoed questions repeat-cost.
    expect(run(t).questions.filter((q) => q.outcome === "auto_vetoed"))
      .toHaveLength(2);
  });

  test("the die is public and comes from the seeded RNG", () => {
    const t = void_(5);
    askOk(t, "radar.r1");
    expect(seeker(t)).toContain("CurseWindowAdvanced");
    const roll = payloads(t, "CurseWindowAdvanced")[0]!["roll"] as {
      face: number;
    };
    expect(roll.face).toBe(faces(5, "run-1-curse-1", 1)[0]);
    expect(instance(t).special).toMatchObject({ rolls: 1, remaining: 2 });
  });
});

describe("Curse of the Chasm", () => {
  const chasm = (curseSeed: number, extra: Record<string, number> = {}) => {
    const t = play({ x_curse_chasm: 1, randomize: 1, ...extra }, { curseSeed });
    ok(
      t,
      cast(card(t, "x_curse_chasm"), {
        discard: { cardIds: [card(t, "randomize")] },
      }),
    );
    return t;
  };

  test("1-4 randomizes the question with a pick from the pool; 5-6 leaves it", () => {
    const seed = seedWhere("run-1-curse-1", (f) => f[0]! <= 4 && f[1]! >= 5, 2);
    const t = chasm(seed);
    const events = askOk(t, "radar.r1");
    expect(events).toEqual([
      "QuestionAsked",
      "QuestionAutoResolved",
      "QuestionRandomized",
      "QuestionAsked",
      "AnswerComputed",
      "CurseWindowAdvanced",
    ]);
    const replacement = lastQuestion(t);
    expect(replacement.replacedQuestionId).toBe(run(t).questions[0]!.id);
    expect(replacement.category).toBe("radar");
    expect(replacement.catalogId).not.toBe("radar.r1");
    expect(replacement.catalogId).not.toBe("radar.choose");
    expect(payloads(t, "QuestionRandomized")[0]).toMatchObject({
      via: "chasm",
      cardId: null,
    });
    answer(t);
    askOk(t, "radar.r2");
    expect(lastQuestion(t).replacedQuestionId).toBeNull();
    expect(payloads(t, "CurseWindowAdvanced").map((p) => p["roll"]))
      .toMatchObject([{ effect: "randomize" }, { effect: "none" }]);
  });

  test("with Void: Chasm's pick is what the Void die is rolled for", () => {
    const chasmSeed = (s: number) => faces(s, "run-1-curse-1", 1)[0]! <= 4;
    const seed = seedWhere("run-1-curse-2", (f) => f[0]! <= 4, 1);
    // Both curses need a face of 1-4 first; scan for a seed that gives both.
    let both = -1;
    for (let s = 0; s < 256; s++) {
      if (chasmSeed(s) && faces(s, "run-1-curse-2", 1)[0]! <= 4) both = s;
    }
    expect(both).toBeGreaterThanOrEqual(0);
    void seed;
    const t = play({
      x_curse_chasm: 1,
      randomize: 1,
      x_curse_void: 1,
      veto: 1,
    }, { curseSeed: both });
    ok(
      t,
      cast(card(t, "x_curse_chasm"), {
        discard: { cardIds: [card(t, "randomize")] },
      }),
    );
    ok(
      t,
      cast(card(t, "x_curse_void"), {
        discard: { cardIds: [card(t, "veto")] },
      }),
    );
    expect(askOk(t, "radar.r1")).toEqual([
      "QuestionAsked",
      "QuestionAutoResolved",
      "QuestionRandomized",
      "QuestionAsked",
      "QuestionAutoResolved",
      "CurseWindowAdvanced",
      "CurseWindowAdvanced",
    ]);
    expect(lastQuestion(t).outcome).toBe("auto_vetoed");
    expect(payloads(t, "CurseWindowAdvanced").map((p) => p["roll"]))
      .toMatchObject([{ effect: "randomize" }, { effect: "veto" }]);
  });
});

// ---------------------------------------------------------------------------

describe("Curse of the Gilded Inquiry", () => {
  const gilded = (secret = "radar.r3") => {
    const t = play({ x_curse_gilded_inquiry: 1, tb_2_3_5: 8 });
    // Back to the discard pile, so there is something to draw.
    ok(
      t,
      intent("DiscardCards", {
        cardIds: deck(t).hand.filter((c) => c.defId === "tb_2_3_5").slice(0, 5)
          .map((c) => c.id),
      } as never),
    );
    const events = ok(t, cast(card(t, "x_curse_gilded_inquiry"), { secret }));
    return { t, events };
  };

  test("the secret question never reaches the seekers", () => {
    const { t, events } = gilded();
    expect(events).toEqual([
      "CardsDiscarded",
      "CurseCast",
      "CurseSecretChosen",
    ]);
    expect(instance(t).special).toEqual({
      kind: "secret_trap",
      secret: "radar.r3",
      removed: null,
    });
    const seen = JSON.stringify(
      project(t.sim as never, SEEKER).map((e) => e.payload),
    );
    expect(seen).not.toContain("radar.r3");
    expect(seeker(t)).not.toContain("CurseSecretChosen");
    expect(seeker(t, true)).toContain("CurseSecretChosen");
    const hider = project(t.sim as never, HIDER_TEAM).map((e) => e.type);
    expect(hider).toContain("CurseSecretChosen");
  });

  test("a secret is required and must be a question of the room's size", () => {
    const t = play({ x_curse_gilded_inquiry: 1 });
    const c = card(t, "x_curse_gilded_inquiry");
    expect(code(t, cast(c))).toBe("error.curse_secret_required");
    expect(code(t, cast(c, { secret: "nope" }))).toBe(
      "error.curse_secret_required",
    );
  });

  test("another question is asked as usual; the next reward is forfeit", () => {
    const { t } = gilded();
    askOk(t, "radar.r1");
    expect(answer(t)).toContain("QuestionClosed");
  });

  test("the secret question is vetoed, the hider draws three, the question is gone", () => {
    const { t } = gilded();
    const hand = deck(t).hand.length;
    const events = askOk(t, "radar.r3");
    expect(events).toEqual([
      "QuestionAsked",
      "QuestionAutoResolved",
      "CurseTrapTriggered",
      "DrawQueued",
      "DiscardPileReshuffled",
      "CardsDrawnDirect",
    ]);
    expect(lastQuestion(t).outcome).toBe("auto_vetoed");
    expect(deck(t).hand.length).toBe(hand + 3);
    // Public: the seekers see the veto and the trap, not why.
    expect(seeker(t)).toContain("CurseTrapTriggered");
    expect(askCode(t, "radar.r3")).toBe("error.question_banned");
    // The cost still waits: the next on-time answer is free.
    expect(instance(t)).toMatchObject({ status: "active", forfeit: "pending" });
    askOk(t, "radar.r1");
    answer(t);
    expect(instance(t).status).toBe("ended");
  });

  test("a replacement that is the secret question triggers it (E-25)", () => {
    const { t } = gilded();
    askOk(t, "radar.r1");
    const r = t.sim.submit(
      intent("ApplyRandomize", {
        questionId: lastQuestion(t).id,
        via: "card",
        cardId: "card-x",
        pick: "radar.r3",
        hiderFix: fixAt(t.clock.now(), HIDER),
      } as never),
      "system",
    );
    expect(r.ok && r.events.map((e) => e.type)).toContain("CurseTrapTriggered");
    expect(lastQuestion(t).outcome).toBe("auto_vetoed");
  });

  test("no cards while Empty Mind's no-draw is active", () => {
    const { t } = gilded();
    ok(
      t,
      intent("SetRewardModifier", { modifier: "no_more_draws" } as never),
      "system",
    );
    const hand = deck(t).hand.length;
    askOk(t, "radar.r3");
    expect(deck(t).hand.length).toBe(hand);
    expect(eventsOf(t, "CurseTrapTriggered")).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------

describe("Curse of the Soothsayer", () => {
  const soothsayer = () => {
    const t = play({ x_curse_soothsayer: 1, curse_right_turn: 1 });
    ok(
      t,
      cast(card(t, "x_curse_soothsayer"), {
        discard: { cardIds: [card(t, "curse_right_turn")] },
      }),
    );
    return t;
  };
  const predict = (t: T, catalogId: string, actor = HOST) =>
    t.sim.submit(
      intent("PredictQuestion", {
        curseId: instance(t).id,
        catalogId,
      } as never),
      actor as never,
    );
  const factor = (t: T) =>
    payloads(t, "QuestionRewardEarned").at(-1)!["soothsayerFactor"];

  test("a right prediction triples the reward, a wrong one takes it", () => {
    const t = soothsayer();
    expect(predict(t, "radar.r1").ok).toBe(true);
    askOk(t, "radar.r1");
    answer(t);
    expect(factor(t)).toBe(3);
    expect(payloads(t, "SoothsayerResolved")[0]).toMatchObject({
      predicted: "radar.r1",
      actual: "radar.r1",
      hit: true,
    });

    predict(t, "radar.r9");
    askOk(t, "radar.r2");
    answer(t);
    expect(factor(t)).toBe(0);
  });

  test("a prediction is for one question; none means the normal reward", () => {
    const t = soothsayer();
    predict(t, "radar.r1");
    askOk(t, "radar.r1");
    answer(t);
    askOk(t, "radar.r2");
    answer(t);
    expect(factor(t)).toBe(1);
    expect(instance(t).status).toBe("active");
  });

  test("the last prediction before the ask counts", () => {
    const t = soothsayer();
    predict(t, "radar.r9");
    predict(t, "radar.r2");
    askOk(t, "radar.r2");
    answer(t);
    expect(factor(t)).toBe(3);
  });

  test("only the hider side predicts, and only real questions", () => {
    const t = soothsayer();
    const seekerTry = predict(t, "radar.r1", B1 as never);
    expect(!seekerTry.ok && seekerTry.error.code).toBe("error.not_hider_team");
    const bad = predict(t, "radar.nope");
    expect(!bad.ok && bad.error.code).toBe("error.unknown_question");
  });

  test("a prediction is a hider secret, and so is the verdict", () => {
    const t = soothsayer();
    predict(t, "radar.r7");
    askOk(t, "radar.r1");
    answer(t);
    const types = seeker(t);
    expect(types).not.toContain("SoothsayerPredicted");
    expect(types).not.toContain("SoothsayerResolved");
    const reward = project(t.sim as never, SEEKER)
      .find((e) => e.type === "QuestionRewardEarned");
    expect(reward?.payload).toEqual({ questionId: lastQuestion(t).id });
  });
});

// ---------------------------------------------------------------------------

describe("Curse of the Tiny Home and Curse of the Prosperous Home", () => {
  test("Tiny Home halves the zone radius from the cast on (E-28 with Prosperous)", () => {
    const t = play({
      x_curse_tiny_home: 1,
      x_curse_prosperous_home: 1,
      tb_12_18_30: 1,
    });
    expect(run(t).zones.at(-1)!.radiusFactor).toBe(1);
    ok(t, cast(card(t, "x_curse_tiny_home")));
    expect(run(t).zones.map((z) => [z.cause, z.radiusFactor])).toEqual([
      ["hiding_period_end", 1],
      ["tiny_home", 0.5],
    ]);
    ok(
      t,
      cast(card(t, "x_curse_prosperous_home"), {
        discard: { cardIds: [card(t, "tb_12_18_30")] },
      }),
    );
    expect(run(t).zones.at(-1)).toMatchObject({
      cause: "prosperous_home",
      radiusFactor: 0.75,
    });
    // The next cast is checked against the current zone.
    expect(t.conditions.requests[0]!.zone!.radiusFactor).toBe(1);
  });

  test("Tiny Home needs the hider inside half the radius", () => {
    const t = play({ x_curse_tiny_home: 1 });
    t.conditions.results.set("zone_radius", FAIL);
    expect(code(t, cast(card(t, "x_curse_tiny_home")))).toBe(
      "error.curse_condition_failed",
    );
    expect(run(t).zones).toHaveLength(1);
    expect(deck(t).hand.map((c) => c.defId)).toContain("x_curse_tiny_home");
  });

  test("seekers see the factor, not where the zone is", () => {
    const t = play({ x_curse_tiny_home: 1 });
    ok(t, cast(card(t, "x_curse_tiny_home")));
    const zone = project(t.sim as never, SEEKER).filter((e) =>
      e.type === "ZoneChanged"
    ).at(-1)!;
    expect(Object.keys(zone.payload as object).sort()).toEqual([
      "cause",
      "radiusFactor",
      "validFrom",
    ]);
  });

  test("the bonus on held time bonuses comes from the catalog", () => {
    expect(tinyHomeBonus()).toBe(0.5);
    expect(cardDef("x_curse_tiny_home")!.params!["bonus"]).toBe(
      tinyHomeBonus(),
    );
    expect(
      cardDef("x_curse_prosperous_home")!.effects.find((e) =>
        e.type === "zone_radius"
      ),
    ).toMatchObject({
      factor: 1 +
        (cardDef("x_curse_prosperous_home")!.params!["expansion"] as number),
    });
  });
});

describe("Curse of the Seventh Seal", () => {
  test("awards the hider clock at the cast, once more", () => {
    const t = play({ x_curse_seventh_seal: 1 });
    t.sim.advance(minutes(20));
    const events = ok(t, cast(card(t, "x_curse_seventh_seal")));
    expect(events).toEqual([
      "CardsDiscarded",
      "CurseCast",
      "BonusAwarded",
      "CurseEnded",
    ]);
    const awards = run(t).scoring.awards;
    expect(awards).toHaveLength(1);
    expect(awards[0]!.source).toMatchObject({ kind: "seventh_seal" });
    expect(awards[0]!.amount.total("minute")).toBe(20);
    expect(seventhSealTotal(awards).total("minute")).toBe(20);
    expect(instance(t)).toMatchObject({
      status: "ended",
      endReason: "applied",
    });
  });
});

// ---------------------------------------------------------------------------

describe("Curse of the Untethered Spirit", () => {
  test("reverses the tracker at the cast, even before the end game (E-44)", () => {
    const t = play({ x_curse_untethered_spirit: 1 });
    const events = ok(t, cast(card(t, "x_curse_untethered_spirit")));
    expect(events).toEqual(["CardsDiscarded", "CurseCast", "TrackerReversed"]);
    expect(instance(t)).toMatchObject({
      status: "active",
      persistent: true,
      special: { kind: "untethered" },
    });
    expect(seeker(t)).toContain("TrackerReversed");
    expect(payloads(t, "TrackerReversed")[0]).toEqual({
      curseId: instance(t).id,
    });
  });

  test("no coordinates in the cast, the event or the seekers' view", () => {
    const t = play({ x_curse_untethered_spirit: 1 });
    ok(t, cast(card(t, "x_curse_untethered_spirit")));
    const seen = JSON.stringify(
      project(t.sim as never, SEEKER).filter((e) =>
        e.type === "CurseCast" || e.type === "TrackerReversed"
      ),
    );
    expect(seen).not.toMatch(/"lat"|"lon"/);
  });

  test("the hiding spot is free only once the end game started", async () => {
    const { hiderMovesFreely } = await import("./expansion.ts");
    const t = play({ x_curse_untethered_spirit: 1 });
    ok(t, cast(card(t, "x_curse_untethered_spirit")));
    expect(hiderMovesFreely(t.sim.state)).toBe(false);
    ok(
      t,
      intent("DeclareEndGame", { hidingSpot: HIDER } as never),
      HOST,
    );
    expect(hiderMovesFreely(t.sim.state)).toBe(true);
  });
});

// ---------------------------------------------------------------------------

describe("Curse of the Long Shot", () => {
  const longShot = () => {
    const t = play({ x_curse_long_shot: 1, x_curse_trickster: 1 });
    ok(t, cast(card(t, "x_curse_long_shot")));
    return t;
  };
  const guess = (t: T, stationId: string, actor = B1) =>
    t.sim.submit(
      intent("GuessLongShotStation", {
        curseId: instance(t).id,
        stationId,
      } as never),
      actor as never,
    );

  test("the guess window is five minutes; it blocks nothing yet", () => {
    const t = longShot();
    expect(instance(t).special).toMatchObject({
      kind: "long_shot",
      outcome: null,
      window: { duration: minutes(5) },
    });
    expect(instance(t).gate).toBeNull();
    askOk(t);
  });

  test("a wrong guess freezes the seekers for the size's time; the station stays secret", () => {
    const t = longShot();
    const r = guess(t, "s2");
    expect(r.ok && r.events.map((e) => e.type)).toEqual(["LongShotResolved"]);
    expect(instance(t).special).toMatchObject({ outcome: "wrong" });
    expect(payloads(t, "LongShotResolved")[0]).toMatchObject({
      outcome: "wrong",
      freeze: minutes(18),
      guess: "s2",
    });
    // No questions, no transit, and no other curse while it holds.
    expect(instance(t).gate).toMatchObject({
      status: "open",
      blocks: ["questions", "transit"],
    });
    expect(askCode(t)).toBe("error.curse_gate_open");
    expect(code(t, cast(card(t, "x_curse_trickster")))).toBe(
      "error.curse_lock_held",
    );
    const view = project(t.sim as never, SEEKER).find((e) =>
      e.type === "LongShotResolved"
    )!;
    expect(view.view).toBe("redacted");
    expect(JSON.stringify(view.payload)).not.toContain("s1");
    // Game clock: it runs out 18 minutes after the guess.
    t.sim.advance(minutes(17));
    expect(askCode(t)).toBe("error.curse_gate_open");
    t.sim.advance(minutes(1));
    expect(instance(t).status).toBe("ended");
    askOk(t);
  });

  test("a correct guess reveals the station to the seekers, and nothing freezes", () => {
    const t = longShot();
    const r = guess(t, "s1");
    expect(r.ok).toBe(true);
    expect(payloads(t, "LongShotResolved")[0]).toMatchObject({
      outcome: "correct",
      guess: "s1",
      freeze: null,
    });
    expect(instance(t)).toMatchObject({
      status: "ended",
      endReason: "cleared",
    });
    const view = project(t.sim as never, SEEKER).find((e) =>
      e.type === "LongShotResolved"
    )!;
    expect(view).toMatchObject({
      view: "revealed",
      revealedBy: "long_shot_correct_guess",
    });
    expect((view.payload as { guess: string }).guess).toBe("s1");
    askOk(t);
  });

  test("the seekers' stream never carries the station before a correct guess", () => {
    const t = longShot();
    expect(
      JSON.stringify(project(t.sim as never, SEEKER)).includes('"s1"'),
    ).toBe(false);
  });

  test("no guess in five minutes counts as wrong", () => {
    const t = longShot();
    t.sim.advance(minutes(5));
    expect(payloads(t, "LongShotResolved")[0]).toMatchObject({
      outcome: "timeout",
      guess: null,
      by: null,
    });
    expect(instance(t).gate!.status).toBe("open");
    expect(guess(t, "s1").ok).toBe(false);
  });

  test("seekers guess; one guess ends the window; the hider cannot", () => {
    const t = longShot();
    const h = guess(t, "s1", HOST as never);
    expect(!h.ok && h.error.code).toBe("error.not_a_seeker");
    expect(guess(t, "", B2).ok).toBe(false);
    expect(guess(t, "s2", B2).ok).toBe(true);
    const again = guess(t, "s1");
    expect(!again.ok && again.error.code).toBe("error.long_shot_resolved");
  });

  test("a guess after a Move is judged against the current station (E-40)", () => {
    const t = longShot();
    // The station moved: the zone's current station is what counts.
    const r = run(t);
    const zone = { ...r.zones.at(-1)!, stationId: "s9" as never };
    t.sim.state.runs = t.sim.state.runs.map((x) =>
      x.id === r.id ? { ...x, zones: [...x.zones, zone] } : x
    );
    expect(guess(t, "s1").ok).toBe(true);
    expect(payloads(t, "LongShotResolved")[0]).toMatchObject({
      outcome: "wrong",
    });
  });

  test("outage grace moves the guess deadline, never the freeze (R15)", () => {
    const t = longShot();
    const castAt = instance(t).castAt;
    t.clock.set(castAt.add(minutes(8)));
    // The server was down from +2 to +8; the deadline at +5 fell inside.
    const events = ok(
      t,
      outageGraceIntent({ from: castAt.add(minutes(2)), to: t.clock.now() }),
      "system",
    );
    expect(events).toContain("LongShotDeadlineExtended");
    expect(instance(t).special).toMatchObject({ outcome: null });
    expect((instance(t).special as { extension: Temporal.Duration }).extension
      .total("minute")).toBe(6);
    // Guess in time, then a second outage over the freeze does nothing.
    expect(guess(t, "s2").ok).toBe(true);
    const guessedAt = t.clock.now();
    t.clock.set(guessedAt.add(minutes(20)));
    const after = ok(
      t,
      outageGraceIntent({
        from: guessedAt.add(minutes(10)),
        to: t.clock.now(),
      }),
      "system",
    );
    expect(after).not.toContain("LongShotDeadlineExtended");
  });

  test("a pause stops the guess window", () => {
    const t = longShot();
    t.sim.advance(minutes(4));
    ok(
      t,
      {
        type: "Pause",
        payload: { reason: "safety" },
        intentId: "p1",
      } as PlayIntent,
      B1,
    );
    t.sim.advance(minutes(30));
    expect(instance(t).special).toMatchObject({ outcome: null });
  });
});

// ---------------------------------------------------------------------------

describe("Curse of the Post Office", () => {
  const office = () => {
    const t = play({ x_curse_post_office: 1 });
    t.conditions.results.set("seekers_near_post_office", {
      check: "computed",
      pass: true,
      seekers: [],
      facts: {},
    });
    return t;
  };
  const castOffice = (t: T) =>
    cast(card(t, "x_curse_post_office"), {
      assertions: ["post_office_open_next_hour"],
      homeAddress: "Hauptstrasse 1, 8000 Zurich",
    });

  test("the address goes to the seeker side only", () => {
    const t = office();
    ok(t, castOffice(t));
    const all = (viewer: Viewer, revealed = false) =>
      JSON.stringify(
        t.sim.events.flatMap((e) => {
          const p = gameVisibility.project(
            e,
            viewer,
            revealed
              ? { ...NO_REVEALS, revealedRuns: new Set([run(t).id]) }
              : NO_REVEALS,
          );
          return p === null ? [] : [p];
        }),
      );
    expect(all(SEEKER)).toContain("Hauptstrasse");
    expect(all({ class: "spectator" })).not.toContain("Hauptstrasse");
    expect(all(HIDER_TEAM)).not.toContain("Hauptstrasse");
    expect(all({ class: "spectator" }, true)).not.toContain("Hauptstrasse");
    // Not on the card, not in the state.
    expect(JSON.stringify(curses(t))).not.toContain("Hauptstrasse");
    expect(JSON.stringify(t.sim.state)).not.toContain("Hauptstrasse");
  });

  test("an address is required; the letter needs a photo before the next ask", () => {
    const t = office();
    expect(
      code(
        t,
        cast(card(t, "x_curse_post_office"), {
          assertions: ["post_office_open_next_hour"],
        }),
      ),
    ).toBe("error.curse_home_address_required");
    ok(t, castOffice(t));
    expect(instance(t).special).toEqual({ kind: "post_office" });
    expect(askCode(t)).toBe("error.curse_constraint_unmet");
    expect(
      code(
        t,
        intent("SatisfyCurseConstraint", { curseId: instance(t).id } as never),
        B1,
      ),
    ).toBe("error.curse_evidence_required");
    ok(
      t,
      intent("SatisfyCurseConstraint", {
        curseId: instance(t).id,
        evidence: [{ kind: "photo", ref: "m1" }],
      } as never),
      B1,
    );
    askOk(t);
    expect(instance(t).status).toBe("ended");
  });
});

// ---------------------------------------------------------------------------

describe("computed next-question constraints", () => {
  const sat = (t: T, extra: Record<string, unknown> = {}) =>
    t.sim.submit(
      intent("SatisfyCurseConstraint", {
        curseId: instance(t).id,
        ...extra,
      } as never),
      B1 as never,
    );

  test("Rewind: the ask must come from the last ask location", () => {
    const t = play({ x_curse_rewind: 1 });
    askOk(t, "radar.r1");
    answer(t);
    ok(t, cast(card(t, "x_curse_rewind")));
    t.conditions.constraints.set("rewind_ask_from_last_place", {
      check: "computed",
      pass: false,
      facts: {},
    });
    expect(askCode(t, "radar.r2")).toBe("error.curse_constraint_failed");
    // The adapter got the previous ask location, not a made-up one.
    expect(t.conditions.constraintRequests.at(-1)!.reference).toMatchObject(
      NEAR,
    );
    t.conditions.constraints.set("rewind_ask_from_last_place", {
      check: "computed",
      pass: true,
      facts: {},
    });
    askOk(t, "radar.r2");
    expect(instance(t).status).toBe("ended");
  });

  test("Grass-Toucher: judged by the street layer; seekers cannot declare past a failure", () => {
    const t = play({ x_curse_grass_toucher: 1 });
    ok(t, cast(card(t, "x_curse_grass_toucher")));
    t.conditions.constraints.set("grass_toucher_far_from_named_street", {
      check: "computed",
      pass: false,
      facts: {},
    });
    sat(t);
    expect(askCode(t)).toBe("error.curse_constraint_failed");
    t.conditions.constraints.set("grass_toucher_far_from_named_street", {
      check: "asserted",
      reason: "layer_missing",
    });
    askOk(t);
  });

  test("Blind Wanderer: measured from where the seekers stood at the cast", () => {
    const t = play({ x_curse_blind_wanderer: 1 });
    t.conditions.centroid = { lat: 47.5, lon: 8.5 };
    ok(t, cast(card(t, "x_curse_blind_wanderer")));
    expect(instance(t).constraint).toMatchObject({
      reference: { lat: 47.5, lon: 8.5 },
    });
    askOk(t);
    expect(t.conditions.constraintRequests.at(-1)!.reference).toEqual({
      lat: 47.5,
      lon: 8.5,
    });
  });

  test("Blind Wanderer cannot be cast with no seeker position", () => {
    const t = play({ x_curse_blind_wanderer: 1 });
    t.conditions.centroid = null;
    expect(code(t, cast(card(t, "x_curse_blind_wanderer")))).toBe(
      "error.curse_reference_unavailable",
    );
  });

  test("Freewheeler: the classifier decides; a declaration overrides it, per question", () => {
    const t = play({ x_curse_freewheeler: 1 });
    ok(t, cast(card(t, "x_curse_freewheeler")));
    expect(askCode(t)).toBe("error.curse_constraint_unmet");
    t.conditions.constraints.set("ask_on_moving_transit", {
      check: "classifier",
      hint: "on_transit",
    });
    askOk(t, "radar.r1");
    expect(instance(t).constraint!.remaining).toBe(2);
    answer(t);
    t.conditions.constraints.set("ask_on_moving_transit", {
      check: "classifier",
      hint: "off_transit",
    });
    expect(askCode(t, "radar.r2")).toBe("error.curse_constraint_unmet");
    expect(sat(t).ok).toBe(true);
    askOk(t, "radar.r2");
  });

  test("Quill: the next question's category must be the one spelled", () => {
    const t = play({ x_curse_quill: 1 });
    ok(t, cast(card(t, "x_curse_quill")));
    const photos = [{ kind: "photo", ref: "p1" }];
    expect(askCode(t)).toBe("error.curse_constraint_unmet");
    expect(sat(t, { evidence: photos }).ok).toBe(false);
    expect(sat(t, { evidence: photos, category: "nope" }).ok).toBe(false);
    expect(sat(t, { evidence: photos, category: "matching" }).ok).toBe(true);
    expect(instance(t).constraint).toMatchObject({ declared: "matching" });
    expect(askCode(t, "radar.r1")).toBe("error.curse_constraint_unmet");
    askOk(t, "matching.zoo");
    expect(instance(t).status).toBe("ended");
  });
});
