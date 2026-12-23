// Rest-of-run curses: Drained Brain, Spotty Memory, Urban Explorer, U-Turn
// and Overflowing Chalice (01 §5.5, §6.4, §10 E-7, E-8, E-9, E-13, E-14).
import { minutes } from "@jetlag/time";
import { describe, expect, test } from "vitest";
import { cardDef } from "../catalog/all-cards.ts";
import {
  CATEGORIES,
  getCategory,
  questionsForSize,
} from "../catalog/questions.ts";
import { Rng } from "../rng.ts";
import { randomizePool } from "../questions/rules.ts";
import { fixAt, HIDER, NEAR } from "../questions/scenario.ts";
import { curseHooks } from "./hooks.ts";
import { FAIL } from "./fake-conditions.ts";
import {
  defaultMapping,
  planSpottyRoll,
  rollsOwed,
  SPOTTY_DIE_SIDES,
} from "./restrictions.ts";
import {
  B1,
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
const askCode = (t: T, catalogId = "radar.r1", extra = {}) => {
  const r = ask(t, catalogId, extra);
  if (r.ok) throw new Error("expected a rejection");
  return r.error.code;
};
const askOk = (t: T, catalogId = "radar.r1", extra = {}) => {
  const r = ask(t, catalogId, extra);
  if (!r.ok) throw new Error(`ask rejected: ${r.error.code}`);
  return r.events.map((e) => e.type);
};
const answer = (t: T) =>
  ok(
    t,
    intent("SendAnswer", {
      questionId: run(t).questions.at(-1)!.id,
      how: "computed",
      answerFix: fixAt(t.clock.now(), HIDER),
    } as never),
  );

const instance = (t: T, n = 0) => curses(t)[n]!;
const flagged = (t: T) =>
  (eventsOf(t, "QuestionAsked").at(-1)!.payload as { transitOverride: boolean })
    .transitOverride;

/** Draws one card at a time until `defId` is in the hand; the rest stays in the pile. */
function drawUntil(t: T, defId: string, copies = 1): void {
  ok(
    t,
    intent("ChangeHandLimit", { unlimited: true, cause: "test" }),
    "system",
  );
  while (deck(t).hand.filter((c) => c.defId === defId).length < copies) {
    ok(
      t,
      intent("GrantDraw", {
        source: { kind: "powerup", cardId: "x" },
        draw: 1,
        keep: "all",
      } as never),
      "system",
    );
  }
}
/** The id of a question of the category that this size has. */
const questionOf = (category: string, nth = 0, size: "S" | "M" | "L" = "S") =>
  questionsForSize(size).filter((q) => q.category === category)[nth]!.id;

describe("Curse of the Drained Brain", () => {
  const banned = () => [
    questionOf("matching"),
    questionOf("measuring"),
    "radar.r3",
  ];
  const brain = () => {
    const t = toSeeking({ curse_drained_brain: 1, tb_2_3_5: 5 });
    drawAll(t);
    return { t };
  };
  const castBrain = (t: T, ids: unknown = banned()) =>
    ok(t, cast(card(t, "curse_drained_brain"), { params: { banned: ids } }));

  test("the hand is discarded, the three bans are public and last the run", () => {
    const { t } = brain();
    expect(castBrain(t)).toEqual([
      "CardsDiscarded",
      "CardsDiscarded",
      "CurseCast",
    ]);
    expect(deck(t).hand).toHaveLength(0);
    expect(instance(t)).toMatchObject({
      status: "active",
      params: { banned: banned() },
      rest: { kind: "question_ban", banned: banned() },
    });
    // Rest of run, and the lock stays free.
    t.sim.advance(minutes(600));
    expect(instance(t).status).toBe("active");
  });

  test("banned questions cannot be asked or started, others can", () => {
    const { t } = brain();
    castBrain(t);
    for (const id of banned()) {
      expect(askCode(t, id)).toBe("error.question_banned");
    }
    expect(askOk(t, "radar.r1")).toContain("QuestionAsked");
    answer(t);
    expect(askOk(t, "radar.r2")).toContain("QuestionAsked");
  });

  test("a banned thermometer cannot be started", () => {
    const t = toSeeking({ curse_drained_brain: 1, tb_2_3_5: 5 });
    drawAll(t);
    const thermometer = questionOf("thermometer");
    castBrain(t, [thermometer, "radar.r1", questionOf("matching")]);
    expect(
      code(
        t,
        intent("StartThermometer", {
          catalogId: thermometer,
          startFix: fixAt(t.clock.now(), NEAR),
          manualPin: false,
        } as never),
        B1,
      ),
    ).toBe("error.question_banned");
  });

  test("a Randomize cannot land on a banned question", () => {
    const { t } = brain();
    castBrain(t);
    askOk(t, "radar.r1");
    const q = run(t).questions.at(-1)!;
    const deps = { geo: t.geo, hooks: curseHooks() };
    const pool = randomizePool(t.sim.state, run(t), q, deps);
    expect(pool).not.toContain("radar.r3");
    expect(pool).toContain("radar.r2");
  });

  test("the picks are checked: count, known, size, categories, pending", () => {
    const { t } = brain();
    const id = card(t, "curse_drained_brain");
    const cast3 = (banned: unknown) =>
      code(t, cast(id, { params: { banned } }));
    const effect = cardDef("curse_drained_brain")!.effects[0]!;
    expect(effect).toMatchObject({ type: "question_ban" });
    expect(cast3(undefined)).toBe("error.curse_ban_count");
    expect(cast3(banned().slice(0, 2))).toBe("error.curse_ban_count");
    expect(cast3([...banned(), "radar.r4"])).toBe("error.curse_ban_count");
    expect(cast3([1, 2, 3])).toBe("error.curse_ban_count");
    expect(cast3([...banned().slice(0, 2), "nope"])).toBe(
      "error.curse_ban_unknown_question",
    );
    // Tentacles are not asked in a small game.
    expect(cast3([...banned().slice(0, 2), questionOf("tentacle", 0, "M")]))
      .toBe("error.curse_ban_unknown_question");
    expect(cast3(["radar.r1", "radar.r2", questionOf("matching")])).toBe(
      "error.curse_ban_categories",
    );
    // Nothing was spent by the refusals.
    expect(deck(t).hand.length).toBeGreaterThan(1);
    expect(curses(t)).toHaveLength(0);
  });

  test("it can be cast while a question is pending, but cannot ban that one (E-13)", () => {
    const t = toSeeking({ curse_drained_brain: 1, tb_2_3_5: 20 });
    drawUntil(t, "curse_drained_brain");
    ok(
      t,
      intent("GrantDraw", {
        source: { kind: "powerup", cardId: "x" },
        draw: 3,
        keep: "all",
      } as never),
      "system",
    );
    const held = deck(t).hand.length;
    askOk(t, "radar.r1");
    const id = card(t, "curse_drained_brain");
    expect(
      code(
        t,
        cast(id, {
          params: {
            banned: ["radar.r1", questionOf("matching"), questionOf("photo")],
          },
        }),
      ),
    ).toBe("error.curse_ban_pending");
    castBrain(t, ["radar.r3", questionOf("matching"), questionOf("photo")]);
    expect(held).toBeGreaterThan(1);
    expect(deck(t).hand).toHaveLength(0);
    // The reward of the pending question is drawn into the emptied hand.
    expect(answer(t)).toContain("QuestionAnswered");
    const offer = deck(t).offer!;
    ok(
      t,
      intent("ResolveDrawOffer", {
        offerId: offer.id,
        keep: offer.revealed.slice(0, offer.keep).map((c) => c.id),
      } as never),
    );
    expect(deck(t).hand).toHaveLength(offer.keep);
    expect(run(t).questions[0]!.status).toBe("closed");
  });

  test("seekers see the bans, the hider's other cards stay private", async () => {
    const { gameVisibility } = await import("../events.ts");
    const { NO_REVEALS } = await import("../visibility.ts");
    const { t } = brain();
    castBrain(t);
    const cast = t.sim.events.find((e) => e.type === "CurseCast")!;
    const seen = gameVisibility.project(
      cast,
      { class: "seeker_side" },
      NO_REVEALS,
    );
    expect((seen!.payload as { params: unknown }).params).toEqual({
      banned: banned(),
    });
  });
});

describe("Curse of the Spotty Memory", () => {
  const spotty = (size: "S" | "M" | "L" = "S") => {
    const t = toSeeking({ curse_spotty_memory: 1, tb_2_3_5: 4 }, { size });
    drawAll(t);
    ok(
      t,
      cast(card(t, "curse_spotty_memory"), {
        discard: { cardIds: [card(t, "tb_2_3_5")] },
      }),
    );
    return t;
  };
  const roll = (t: T, face?: number, actor = B1) =>
    t.sim.submit(
      intent("RollSpottyCategory", {
        curseId: instance(t).id,
        ...(face === undefined ? {} : { face }),
      } as never),
      actor as never,
    );
  const rollOk = (t: T, face?: number) => {
    const r = roll(t, face);
    if (!r.ok) throw new Error(`rejected: ${r.error.code}`);
    return r.events.map((e) => e.type);
  };
  const rollCode = (t: T, face?: number, actor = B1) => {
    const r = roll(t, face, actor);
    if (r.ok) throw new Error("expected a rejection");
    return r.error.code;
  };
  const rest = (t: T) => {
    const r = instance(t).rest;
    if (r?.kind !== "category_disable") throw new Error("not Spotty Memory");
    return r;
  };

  test("the default mapping is the catalog's die faces, five categories in a small game", () => {
    expect(defaultMapping("S")).toEqual(
      CATEGORIES.filter((c) => c.sizes.includes("S")).map((c) => c.id),
    );
    expect(defaultMapping("S")).toHaveLength(5);
    expect(defaultMapping("L")).toHaveLength(6);
    expect(SPOTTY_DIE_SIDES).toBe(6);
    const t = spotty();
    expect(instance(t)).toMatchObject({
      status: "active",
      rest: { kind: "category_disable", disabled: null, rolls: 0 },
    });
    expect(rest(t).mapping).toEqual(defaultMapping("S"));
  });

  test("the cost is one time bonus; a powerup does not pay", () => {
    const t = toSeeking({
      curse_spotty_memory: 1,
      tb_2_3_5: 1,
      veto: 1,
    });
    drawAll(t);
    expect(
      code(
        t,
        cast(card(t, "curse_spotty_memory"), {
          discard: { cardIds: [card(t, "veto")] },
        }),
      ),
    ).toBe("error.curse_discard_ineligible");
  });

  test("seekers cannot ask until the first roll", () => {
    const t = spotty();
    expect(askCode(t)).toBe("error.curse_roll_due");
    expect(rollCode(t, undefined, HOST)).toBe("error.not_a_seeker");
    expect(rollOk(t, 1)).toEqual(["CurseCategoryRolled"]);
    expect(rest(t)).toMatchObject({ disabled: rest(t).mapping[0], rolls: 1 });
    expect(rollCode(t, 1)).toBe("error.curse_no_roll_due");
  });

  test("the rolled category is disabled for asking; others are open", () => {
    const t = spotty();
    // Face 3 is radar by default.
    rollOk(t, 3);
    expect(rest(t).disabled).toBe("radar");
    expect(askCode(t, "radar.r1")).toBe("error.category_disabled");
    expect(askOk(t, questionOf("matching"))).toContain("QuestionAsked");
  });

  test("a roll is owed after each question and the ask waits for it", () => {
    const t = spotty();
    rollOk(t, 3);
    askOk(t, questionOf("matching"));
    // The pending question is answered whatever the next roll says.
    expect(askCode(t, "radar.r1")).toBe("error.question_pending");
    answer(t);
    expect(askCode(t, "radar.r1")).toBe("error.curse_roll_due");
    // Radar was disabled by the first roll; now matching is.
    rollOk(t, 1);
    expect(rest(t)).toMatchObject({ disabled: "matching", rolls: 2 });
    expect(rollCode(t, 1)).toBe("error.curse_no_roll_due");
    expect(askOk(t, "radar.r1")).toContain("QuestionAsked");
  });

  test("a disabled category of a pending question does not matter (E-8)", () => {
    const t = spotty();
    rollOk(t, 1);
    askOk(t, "radar.r1");
    // The ask is checked against the roll before it; the new roll may
    // disable radar while its question is pending.
    rollOk(t, 3);
    expect(rest(t).disabled).toBe("radar");
    expect(answer(t)).toContain("QuestionAnswered");
  });

  test("a replacement is not a question asked and owes no roll", () => {
    const rest = {
      kind: "category_disable" as const,
      mapping: defaultMapping("S"),
      disabled: null,
      rolls: 0,
      questionsAtCast: 1,
    };
    const q = (replacedQuestionId: string | null) => ({ replacedQuestionId });
    const runWith = (...qs: ReturnType<typeof q>[]) =>
      ({ questions: [q(null), ...qs] }) as never;
    // The cast roll is owed, and nothing else.
    expect(rollsOwed(runWith(), rest)).toBe(1);
    expect(rollsOwed(runWith(q(null)), rest)).toBe(2);
    expect(rollsOwed(runWith(q(null), q("q2")), rest)).toBe(2);
    expect(rollsOwed(runWith(q(null)), { ...rest, rolls: 2 })).toBe(0);
  });

  test("the seekers assign faces to categories before the first roll", () => {
    const t = spotty();
    const id = instance(t).id;
    const map = (categories: unknown, actor = B1) =>
      t.sim.submit(
        intent("SetSpottyMapping", { curseId: id, categories } as never),
        actor as never,
      );
    const reversed = [...defaultMapping("S")].reverse();
    expect(map(reversed, HOST)).toMatchObject({
      ok: false,
      error: { code: "error.not_a_seeker" },
    });
    expect(map(reversed.slice(1))).toMatchObject({
      ok: false,
      error: { code: "error.curse_mapping_invalid" },
    });
    expect(map([...reversed.slice(1), reversed[1]])).toMatchObject({
      ok: false,
      error: { code: "error.curse_mapping_invalid" },
    });
    // Tentacles do not exist in a small game.
    expect(map([...reversed.slice(1), "tentacle"])).toMatchObject({
      ok: false,
      error: { code: "error.curse_mapping_invalid" },
    });
    expect(map(reversed)).toMatchObject({ ok: true });
    expect(rest(t).mapping).toEqual(reversed);
    rollOk(t, 1);
    expect(rest(t).disabled).toBe(reversed[0]);
    expect(map(defaultMapping("S"))).toMatchObject({
      ok: false,
      error: { code: "error.curse_mapping_locked" },
    });
  });

  test("a six is rerolled in a small game and is a category in a large one", () => {
    const small = spotty("S");
    expect(rollCode(small, 6)).toBe("error.curse_roll_reroll");
    expect(rollCode(small, 7)).toBe("error.curse_dice_invalid");
    expect(rollCode(small, 0)).toBe("error.curse_dice_invalid");
    // Nothing was rolled.
    expect(rest(small).rolls).toBe(0);
    const large = spotty("L");
    expect(rollOk(large, 6)).toEqual(["CurseCategoryRolled"]);
    expect(rest(large).disabled).toBe("tentacle");
  });

  test("the server rolls from the seeded RNG and records the dice it used", () => {
    const t = spotty();
    const before = run(t).curses.diceRolls;
    rollOk(t);
    const e = eventsOf(t, "CurseCategoryRolled")[0]!.payload as {
      face: number;
      source: string;
      serverDice: number;
    };
    expect(e.source).toBe("server");
    expect(e.face).toBeGreaterThanOrEqual(1);
    expect(e.face).toBeLessThanOrEqual(5);
    expect(e.serverDice).toBeGreaterThanOrEqual(1);
    expect(run(t).curses.diceRolls).toBe(before + e.serverDice);
    expect(rest(t).disabled).toBe(rest(t).mapping[e.face - 1]);
  });

  test("planSpottyRoll loops past faces off the mapping", () => {
    const faces = [6, 6, 4];
    const rng = {
      stream: (_purpose: string, counter: number) => ({
        die: () => faces[counter]!,
      }),
    } as unknown as Rng;
    const r = {
      kind: "category_disable" as const,
      mapping: defaultMapping("S"),
      disabled: null,
      rolls: 0,
      questionsAtCast: 0,
    };
    expect(planSpottyRoll(r, undefined, rng, "run", 0)).toEqual({
      face: 4,
      category: defaultMapping("S")[3],
      source: "server",
      serverDice: 3,
    });
    // The counter moves with the dice that were used.
    expect(planSpottyRoll(r, undefined, rng, "run", 2)).toMatchObject({
      face: 4,
      serverDice: 1,
    });
  });

  test("a rest-of-run curse is not a lock", () => {
    const t = toSeeking({
      curse_spotty_memory: 1,
      curse_right_turn: 1,
      tb_2_3_5: 3,
    });
    drawAll(t);
    ok(
      t,
      cast(card(t, "curse_spotty_memory"), {
        discard: { cardIds: [card(t, "tb_2_3_5")] },
      }),
    );
    ok(
      t,
      cast(card(t, "curse_right_turn"), {
        discard: { cardIds: [card(t, "tb_2_3_5")] },
      }),
    );
    expect(curses(t)).toHaveLength(2);
  });

  test("the rolls are public events", async () => {
    const { gameVisibility } = await import("../events.ts");
    const { NO_REVEALS } = await import("../visibility.ts");
    const t = spotty();
    rollOk(t, 2);
    const e = eventsOf(t, "CurseCategoryRolled")[0]!;
    expect(
      gameVisibility.project(e, { class: "seeker_side" }, NO_REVEALS),
    ).not.toBeNull();
  });
});

describe("Curse of the Urban Explorer", () => {
  const explorer = () => {
    const t = toSeeking({ curse_urban_explorer: 1, tb_2_3_5: 4 });
    drawAll(t);
    ok(
      t,
      cast(card(t, "curse_urban_explorer"), {
        discard: {
          cardIds: [card(t, "tb_2_3_5"), card(t, "tb_2_3_5", 1)],
        },
      }),
    );
    return t;
  };

  test("a question off transit is asked as usual", () => {
    const t = explorer();
    expect(instance(t)).toMatchObject({
      status: "active",
      rest: { kind: "no_ask_on_transit" },
    });
    t.geo.transit = { onMovingTransit: false, routePattern: null };
    expect(askOk(t)).toContain("QuestionAsked");
    expect(flagged(t)).toBe(false);
  });

  test("the classifier blocks asking on transit and in a station area", () => {
    const t = explorer();
    t.geo.transit = { onMovingTransit: true, routePattern: null };
    expect(askCode(t)).toBe("error.curse_no_ask_on_transit");
    t.geo.transit = {
      onMovingTransit: false,
      routePattern: null,
      onTransit: true,
    };
    expect(askCode(t)).toBe("error.curse_no_ask_on_transit");
    t.geo.transit = {
      onMovingTransit: false,
      routePattern: null,
      inStationArea: true,
    };
    expect(askCode(t)).toBe("error.curse_no_ask_on_transit");
  });

  test("the seekers may override a false positive; the question is flagged", () => {
    const t = explorer();
    t.geo.transit = {
      onMovingTransit: false,
      routePattern: null,
      inStationArea: true,
    };
    expect(askOk(t, "radar.r1", { transitOverride: true })).toContain(
      "QuestionAsked",
    );
    expect(flagged(t)).toBe(true);
  });

  test("an unneeded override is not flagged", () => {
    const t = explorer();
    askOk(t, "radar.r1", { transitOverride: true });
    expect(flagged(t)).toBe(false);
  });

  test("a question asked on transit before the cast is still answered (E-9)", () => {
    const t = toSeeking({ curse_urban_explorer: 1, tb_2_3_5: 4 });
    drawAll(t);
    t.geo.transit = { onMovingTransit: true, routePattern: null };
    askOk(t);
    ok(
      t,
      cast(card(t, "curse_urban_explorer"), {
        discard: {
          cardIds: [card(t, "tb_2_3_5"), card(t, "tb_2_3_5", 1)],
        },
      }),
    );
    expect(answer(t)).toContain("QuestionAnswered");
    expect(askCode(t, "radar.r2")).toBe("error.curse_no_ask_on_transit");
  });

  test("it lasts the rest of the run", () => {
    const t = explorer();
    t.sim.advance(minutes(600));
    expect(instance(t).status).toBe("active");
  });
});

describe("Curse of the U-Turn", () => {
  const uTurn = () => {
    const t = toSeeking({ curse_u_turn: 1, curse_right_turn: 1, tb_2_3_5: 2 });
    drawAll(t);
    return t;
  };

  test("the condition must hold when it is cast", () => {
    const t = uTurn();
    t.conditions.results.set("seekers_heading_wrong_way", FAIL);
    expect(code(t, cast(card(t, "curse_u_turn"), { params: { pattern: 4 } })))
      .toBe("error.curse_condition_failed");
    expect(curses(t)).toHaveLength(0);
  });

  test("the pattern the hider confirmed goes to the condition port", () => {
    const t = uTurn();
    ok(t, cast(card(t, "curse_u_turn"), { params: { pattern: 4 } }));
    expect(t.conditions.requests.at(-1)).toMatchObject({ pattern: 4 });
    expect(instance(t)).toMatchObject({
      status: "active",
      params: { pattern: 4 },
      persistent: true,
      rest: { kind: "forced_action", ruleId: "u_turn_disembark", done: false },
    });
  });

  test("questions stay open and the lock is free until the seekers report", () => {
    const t = uTurn();
    ok(t, cast(card(t, "curse_u_turn"), { params: { pattern: 4 } }));
    expect(askOk(t)).toContain("QuestionAsked");
    ok(
      t,
      cast(card(t, "curse_right_turn"), {
        discard: { cardIds: [card(t, "tb_2_3_5")] },
      }),
    );
    expect(curses(t)).toHaveLength(2);
  });

  test("the seekers report that they got off; the curse ends", () => {
    const t = uTurn();
    ok(t, cast(card(t, "curse_u_turn"), { params: { pattern: 4 } }));
    const done = (actor = B1) =>
      t.sim.submit(
        intent("CompleteForcedAction", { curseId: instance(t).id } as never),
        actor as never,
      );
    expect(done(HOST)).toMatchObject({
      ok: false,
      error: { code: "error.not_a_seeker" },
    });
    t.sim.advance(minutes(600));
    expect(instance(t).status).toBe("active");
    const r = done();
    expect(r.ok && r.events.map((e) => e.type)).toEqual([
      "CurseForcedActionDone",
      "CurseEnded",
    ]);
    expect(instance(t)).toMatchObject({
      status: "ended",
      endReason: "cleared",
      rest: { done: true },
    });
    expect(deck(t).inPlay).toHaveLength(0);
    expect(done()).toMatchObject({
      ok: false,
      error: { code: "error.unknown_curse" },
    });
  });

  test("only a forced action is reported done", () => {
    const t = toSeeking({ curse_drained_brain: 1, tb_2_3_5: 2 });
    drawAll(t);
    ok(
      t,
      cast(card(t, "curse_drained_brain"), {
        params: {
          banned: ["radar.r1", questionOf("matching"), questionOf("photo")],
        },
      }),
    );
    expect(
      code(
        t,
        intent("CompleteForcedAction", { curseId: instance(t).id } as never),
        B1,
      ),
    ).toBe("error.curse_no_forced_action");
    expect(
      code(
        t,
        intent("RollSpottyCategory", { curseId: instance(t).id } as never),
        B1,
      ),
    ).toBe("error.curse_not_spotty");
    expect(
      code(
        t,
        intent("SetSpottyMapping", {
          curseId: instance(t).id,
          categories: [],
        } as never),
        B1,
      ),
    ).toBe("error.curse_not_spotty");
  });
});

describe("Curse of the Overflowing Chalice", () => {
  const charges = () => {
    const e = cardDef("curse_overflowing_chalice")!.effects[0]!;
    if (e.type !== "reward_modifier" || e.questions === undefined) {
      throw new Error("catalog");
    }
    return e.questions;
  };
  /** The curse is in the hand; the draw pile has cards left for rewards. */
  const chalice = (copies = 1) => {
    const t = toSeeking({ curse_overflowing_chalice: copies, tb_2_3_5: 40 });
    drawUntil(t, "curse_overflowing_chalice", copies);
    return t;
  };
  const castChalice = (t: T) => {
    drawUntil(t, "tb_2_3_5");
    return ok(
      t,
      cast(card(t, "curse_overflowing_chalice"), {
        discard: { cardIds: [card(t, "tb_2_3_5")] },
      }),
    );
  };
  const resolve = (t: T) => {
    const offer = deck(t).offer!;
    ok(
      t,
      intent("ResolveDrawOffer", {
        offerId: offer.id,
        keep: offer.revealed.slice(0, offer.keep).map((c) => c.id),
      } as never),
    );
  };

  test("the cast adds the catalog's charges to the deck and the curse ends", () => {
    const t = chalice();
    expect(castChalice(t)).toEqual([
      "CardsDiscarded",
      "CardsDiscarded",
      "CurseCast",
      "RewardModifierChanged",
      "CurseEnded",
    ]);
    expect(deck(t).modifiers.chaliceCharges).toBe(charges());
    expect(instance(t)).toMatchObject({
      status: "ended",
      endReason: "applied",
    });
  });

  test("the next rewards draw one more card, then it stops", () => {
    const t = chalice();
    castChalice(t);
    const radar = getCategory("radar");
    for (let i = 1; i <= charges() + 1; i++) {
      askOk(t, `radar.r${i}`);
      answer(t);
      const offer = deck(t).offer!;
      const expected = i <= charges()
        ? radar.chaliceReward.draw
        : radar.reward.draw;
      expect(offer.revealed, `question ${i}`).toHaveLength(expected);
      // The question stays open for rewards until the pick is made.
      expect(run(t).questions.at(-1)!.status).toBe("rewarding");
      resolve(t);
      expect(run(t).questions.at(-1)!.status).toBe("closed");
    }
    expect(deck(t).modifiers.chaliceCharges).toBe(0);
  });

  test("a late answer draws nothing and uses no charge", () => {
    const t = chalice();
    castChalice(t);
    askOk(t, "radar.r1");
    t.sim.advance(minutes(6));
    answer(t);
    expect(deck(t).offer).toBeNull();
    expect(run(t).questions.at(-1)!.status).toBe("closed");
    expect(deck(t).modifiers.chaliceCharges).toBe(charges());
  });

  test("two casts add up", () => {
    const t = chalice(2);
    for (let n = 0; n < 2; n++) castChalice(t);
    expect(deck(t).modifiers.chaliceCharges).toBe(charges() * 2);
  });
});
