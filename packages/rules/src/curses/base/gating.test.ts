// The base curses that block questions until cleared, or constrain the next
// question (01 §5.5.1 #1-3, 6-7, 9-10, 12, 14-16, 18-19, 21, 23; §10 E-2,
// E-18, E-20, E-41). Hidden Hangman is in `hangman.test.ts`.
import { minutes } from "@jetlag/time";
import { describe, expect, test } from "vitest";
import { baseCard } from "../../catalog/cards.ts";
import { fixAt, HIDER, NEAR } from "../../questions/scenario.ts";
import { FAIL } from "../fake-conditions.ts";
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
  HOST,
  intent,
  ok,
  run,
  type T,
  toSeeking,
} from "../scenario.ts";

const PHOTO = [{ kind: "photo", ref: "media-1" }];
const VIDEO = [{ kind: "video", ref: "media-2" }];
const instance = (t: T, n = 0) => curses(t)[n]!;

const cast = (cardId: string, extra: Record<string, unknown> = {}) =>
  intent("CastCurse", { cardId, ...extra } as never);

function ask(t: T, catalogId = "radar.r1") {
  return t.sim.submit(
    intent("AskQuestion", {
      catalogId,
      askFix: fixAt(t.clock.now(), NEAR),
      manualPin: false,
      hiderFix: fixAt(t.clock.now(), HIDER),
    } as never),
    B1 as never,
  );
}
const askCode = (t: T, catalogId = "radar.r1") => {
  const r = ask(t, catalogId);
  return r.ok ? "ok" : r.error.code;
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

const claim = (t: T, evidence: unknown = PHOTO, n = 0, actor = B1) =>
  t.sim.submit(
    intent(
      "ClaimCurseClear",
      { curseId: instance(t, n).id, evidence } as never,
    ),
    actor as never,
  );
const confirm = (t: T, n = 0) =>
  ok(
    t,
    intent("ConfirmCurseClear", { curseId: instance(t, n).id } as never),
    A2,
  );

/** Seekers claim with `evidence`, the hider confirms, the gate is cleared. */
function clearGate(t: T, evidence: unknown = PHOTO, n = 0) {
  const r = claim(t, evidence, n);
  if (!r.ok) throw new Error(`claim rejected: ${r.error.code}`);
  confirm(t, n);
}

/** Casts a curse with no cost beyond discards, and returns its card id. */
function castWith(
  t: T,
  defId: string,
  extra: Record<string, unknown> = {},
) {
  drawAll(t);
  return ok(t, cast(card(t, defId), extra));
}

describe("Zoologist", () => {
  const castZoo = (t: T) =>
    castWith(t, "curse_zoologist", { evidence: PHOTO, record: "bird" });

  test("blocks questions until a photo is claimed and confirmed", () => {
    const t = toSeeking({ curse_zoologist: 1 });
    castZoo(t);
    expect(instance(t)).toMatchObject({
      cost: { evidence: PHOTO, record: "bird" },
      gate: {
        blocks: ["questions"],
        requirementId: "zoologist_same_category_photo",
      },
    });
    expect(askCode(t)).toBe("error.curse_gate_open");
    expect(claim(t, [], 0).ok).toBe(false);
    expect(claim(t, VIDEO, 0).ok).toBe(false);
    expect(claim(t, PHOTO, 0, HOST).ok).toBe(false);
    clearGate(t);
    expect(instance(t).status).toBe("ended");
    expect(askCode(t)).toBe("ok");
  });

  test("E-2: a pending question is still answered; the next one is blocked", () => {
    const t = toSeeking({ curse_zoologist: 1 });
    drawAll(t);
    expect(askCode(t)).toBe("ok");
    ok(
      t,
      cast(card(t, "curse_zoologist"), { evidence: PHOTO, record: "bird" }),
    );
    answer(t);
    t.sim.advance(minutes(1));
    expect(askCode(t, "radar.r2")).toBe("error.curse_gate_open");
  });

  test("a disputed claim leaves the gate shut and the seekers try again", () => {
    const t = toSeeking({ curse_zoologist: 1 });
    castZoo(t);
    expect(claim(t).ok).toBe(true);
    ok(
      t,
      intent("DisputeCurseClear", { curseId: instance(t).id } as never),
      HOST,
    );
    expect(askCode(t)).toBe("error.curse_gate_open");
    clearGate(t);
    expect(askCode(t)).toBe("ok");
  });
});

describe("Unguided Tourist", () => {
  test("the hider asserts the seekers are outside; the gate blocks questions and transit", () => {
    const t = toSeeking({ curse_unguided_tourist: 1 });
    drawAll(t);
    const id = card(t, "curse_unguided_tourist");
    expect(code(t, cast(id))).toBe("error.curse_condition_assertion_required");
    ok(t, cast(id, { assertions: ["seekers_outside"] }));
    expect(instance(t)).toMatchObject({
      cost: {
        conditions: [{ conditionId: "seekers_outside", outcome: "asserted" }],
      },
      gate: { blocks: ["questions", "transit"], evidenceKinds: ["photo"] },
    });
    // Asserted only: the port is not asked.
    expect(t.conditions.requests).toHaveLength(0);
    expect(askCode(t)).toBe("error.curse_gate_open");
    clearGate(t);
    expect(askCode(t)).toBe("ok");
  });
});

describe("Endless Tumble", () => {
  test("a 5 or 6 on the cast roll spends the card with no effect", () => {
    const t = toSeeking({ curse_endless_tumble: 1 });
    drawAll(t);
    const id = card(t, "curse_endless_tumble");
    expect(ok(t, cast(id, { diceRoll: 6 }))).toContain("CurseFizzled");
    expect(curses(t)).toHaveLength(0);
    expect(deck(t).discardPile.map((c) => c.id)).toContain(id);
    expect(askCode(t)).toBe("ok");
  });

  test("each hit awards 10 minutes (small game) while the seekers are rolling", () => {
    const t = toSeeking({ curse_endless_tumble: 1 });
    castWith(t, "curse_endless_tumble", { diceRoll: 3 });
    const id = instance(t).id;
    for (const by of [B1, HOST, C1]) {
      ok(t, intent("ReportWatchFailure", { curseId: id } as never), by);
    }
    expect(run(t).scoring.awards.map((a) => a.amount)).toEqual([
      minutes(10),
      minutes(10),
      minutes(10),
    ]);
    expect(instance(t).watch!.triggers).toBe(3);
    expect(askCode(t)).toBe("error.curse_gate_open");
  });

  test("a hit counts until the gate clears; then the curse is over", () => {
    const t = toSeeking({ curse_endless_tumble: 1 }, { size: "L" });
    castWith(t, "curse_endless_tumble", { diceRoll: 1 });
    const id = instance(t).id;
    ok(t, intent("ReportWatchFailure", { curseId: id } as never), B2);
    expect(run(t).scoring.awards.map((a) => a.amount)).toEqual([minutes(30)]);
    clearGate(t, VIDEO);
    expect(instance(t)).toMatchObject({
      status: "ended",
      endReason: "cleared",
    });
    expect(
      code(t, intent("ReportWatchFailure", { curseId: id } as never), B2),
    ).toBe("error.unknown_curse");
    expect(askCode(t)).toBe("ok");
  });
});

describe("Mediocre Travel Agent", () => {
  const DEST = { lat: 47.001, lon: 8.001 };

  test("a destination that is not farther from the hider blocks the cast", () => {
    const t = toSeeking({ curse_mediocre_travel_agent: 1 });
    drawAll(t);
    t.conditions.results.set("destination_farther_than_seekers", FAIL);
    expect(
      code(
        t,
        cast(card(t, "curse_mediocre_travel_agent"), {
          params: { destination: DEST },
        }),
      ),
    ).toBe("error.curse_condition_failed");
    expect(curses(t)).toHaveLength(0);
  });

  test("seekers on transit: the hider must override the classifier", () => {
    const t = toSeeking({ curse_mediocre_travel_agent: 1 });
    drawAll(t);
    t.conditions.results.set("seekers_not_on_transit", {
      check: "classifier",
      hint: "on_transit",
      seekers: [],
      missing: [],
    });
    const id = card(t, "curse_mediocre_travel_agent");
    const params = { destination: DEST };
    expect(code(t, cast(id, { params }))).toBe(
      "error.curse_condition_assertion_required",
    );
    ok(
      t,
      cast(id, { params, assertions: ["seekers_not_on_transit"] }),
    );
    expect(instance(t).cost.conditions.map((c) => c.outcome)).toEqual([
      "met",
      "classifier_overridden",
    ]);
  });

  test("a lost souvenir awards the time in a medium game (30/45/60)", () => {
    const t = toSeeking({ curse_mediocre_travel_agent: 1 }, { size: "M" });
    castWith(t, "curse_mediocre_travel_agent", {
      params: { destination: DEST },
    });
    expect(instance(t).gate!.dwell).toEqual(minutes(5));
    expect(instance(t).watch!.award).toEqual(minutes(45));
  });
});

describe("Luxury Car", () => {
  test("a photo and the car's model and year are recorded", () => {
    const t = toSeeking({ curse_luxury_car: 1 });
    drawAll(t);
    const id = card(t, "curse_luxury_car");
    expect(code(t, cast(id, { evidence: PHOTO }))).toBe(
      "error.curse_record_missing",
    );
    expect(code(t, cast(id, { evidence: PHOTO, record: 2019 }))).toBe(
      "error.curse_record_missing",
    );
    ok(t, cast(id, { evidence: PHOTO, record: "Audi A4, 2019" }));
    expect(instance(t).cost.record).toBe("Audi A4, 2019");
    expect(askCode(t)).toBe("error.curse_gate_open");
    clearGate(t);
    expect(askCode(t)).toBe("ok");
  });
});

describe("Bridge Troll", () => {
  test("every seeker must be far from the hider; a failing seeker blocks the cast", () => {
    const t = toSeeking({ curse_bridge_troll: 1 });
    drawAll(t);
    t.conditions.results.set("seekers_far_from_hider", FAIL);
    expect(code(t, cast(card(t, "curse_bridge_troll")))).toBe(
      "error.curse_condition_failed",
    );
    const req = t.conditions.requests[0]!;
    expect(req).toMatchObject({ size: "S", units: "metric" });
    expect(req.card.costs[0]).toMatchObject({
      params: { subject: "all_seekers" },
    });
  });

  test("E-18: a seeker with a stale fix is asserted by the hider, flagged", () => {
    const t = toSeeking({ curse_bridge_troll: 1 });
    drawAll(t);
    t.conditions.results.set("seekers_far_from_hider", {
      check: "partial",
      pass: true,
      seekers: [],
      missing: [C1],
      facts: {},
    });
    const id = card(t, "curse_bridge_troll");
    expect(code(t, cast(id))).toBe("error.curse_condition_assertion_required");
    ok(t, cast(id, { assertions: ["seekers_far_from_hider"] }));
    expect(instance(t).cost.conditions).toMatchObject([
      { outcome: "asserted_inputs_stale" },
    ]);
  });

  test("it gates the next question only, then ends; the card goes to the discard pile", () => {
    const t = toSeeking({ curse_bridge_troll: 1 });
    castWith(t, "curse_bridge_troll");
    const id = instance(t).id;
    expect(askCode(t)).toBe("error.curse_constraint_unmet");
    ok(t, intent("SatisfyCurseConstraint", { curseId: id } as never), C1);
    expect(askCode(t)).toBe("ok");
    expect(instance(t)).toMatchObject({ status: "ended" });
    expect(deck(t).inPlay).toHaveLength(0);
    answer(t);
    expect(askCode(t, "radar.r2")).toBe("ok");
  });
});

describe("Water Weight", () => {
  test("the seekers must be near water at the cast", () => {
    const t = toSeeking({ curse_water_weight: 1 });
    drawAll(t);
    t.conditions.results.set("seekers_near_water", FAIL);
    expect(code(t, cast(card(t, "curse_water_weight")))).toBe(
      "error.curse_condition_failed",
    );
  });

  test("acquiring the water clears the gate; losing it later awards 30 minutes (S)", () => {
    const t = toSeeking({ curse_water_weight: 1 });
    castWith(t, "curse_water_weight");
    expect(instance(t)).toMatchObject({
      gate: { subjects: 3 },
      watch: { status: "pending_gate", award: minutes(30), once: true },
    });
    expect(askCode(t)).toBe("error.curse_gate_open");
    clearGate(t);
    expect(instance(t)).toMatchObject({
      status: "active",
      watch: { status: "active" },
    });
    expect(askCode(t)).toBe("ok");
    ok(
      t,
      intent("ReportWatchFailure", { curseId: instance(t).id } as never),
      B2,
    );
    expect(run(t).scoring.awards.map((a) => a.amount)).toEqual([minutes(30)]);
    expect(instance(t).status).toBe("ended");
  });

  test("the lock is free once the gate is cleared, though the watch stays", () => {
    const t = toSeeking({ curse_water_weight: 1, curse_zoologist: 1 });
    castWith(t, "curse_water_weight");
    expect(
      code(
        t,
        cast(card(t, "curse_zoologist"), { evidence: PHOTO, record: "bug" }),
      ),
    ).toBe("error.curse_lock_held");
    clearGate(t);
    ok(t, cast(card(t, "curse_zoologist"), { evidence: PHOTO, record: "bug" }));
  });
});

describe("Cairn", () => {
  test("the cost is started, cast at once and cannot be abandoned", () => {
    const t = toSeeking({ curse_cairn: 1 });
    drawAll(t);
    const id = card(t, "curse_cairn");
    expect(code(t, cast(id, { evidence: PHOTO, record: 5 }))).toBe(
      "error.curse_cost_not_started",
    );
    ok(t, intent("StartCurseCost", { cardId: id }));
    expect(code(t, cast(id, { evidence: PHOTO }))).toBe(
      "error.curse_record_missing",
    );
    expect(code(t, cast(id, { evidence: PHOTO, record: "five" }))).toBe(
      "error.curse_record_missing",
    );
    ok(t, cast(id, { evidence: VIDEO, record: 5 }));
    expect(instance(t)).toMatchObject({
      cost: { record: 5 },
      gate: { requirementId: "cairn_same_height" },
    });
    expect(askCode(t)).toBe("error.curse_gate_open");
    // Photo or video clears it.
    clearGate(t, VIDEO);
    expect(askCode(t)).toBe("ok");
  });

  test("it cannot start while another gating curse holds the lock", () => {
    const t = toSeeking({ curse_cairn: 1, curse_luxury_car: 1 });
    drawAll(t);
    ok(
      t,
      cast(card(t, "curse_luxury_car"), { evidence: PHOTO, record: "Fiat" }),
    );
    expect(
      code(t, intent("StartCurseCost", { cardId: card(t, "curse_cairn") })),
    ).toBe("error.curse_lock_held");
    clearGate(t);
    ok(t, intent("StartCurseCost", { cardId: card(t, "curse_cairn") }));
  });
});

describe("Impressionable Consumer", () => {
  test("the next question is free: its reward is forfeited once it is answered on time", () => {
    const t = toSeeking({ curse_impressionable_consumer: 1, tb_2_3_5: 5 });
    castWith(t, "curse_impressionable_consumer");
    expect(instance(t)).toMatchObject({
      forfeit: "pending",
      gate: { blocks: ["questions"] },
    });
    expect(askCode(t)).toBe("error.curse_gate_open");
    clearGate(t);
    // The gate is clear, the forfeit is not yet used.
    expect(instance(t).status).toBe("active");
    expect(askCode(t)).toBe("ok");
    const events = answer(t);
    expect(events).not.toContain("QuestionRewardEarned");
    expect(events).toContain("CurseRewardForfeitUsed");
    expect(instance(t).status).toBe("ended");
  });
});

describe("Egg Partner", () => {
  const eggCast = (t: T) => {
    drawAll(t);
    return ok(
      t,
      cast(card(t, "curse_egg_partner"), {
        discard: { cardIds: [card(t, "tb_2_3_5"), card(t, "tb_2_3_5", 1)] },
      }),
    );
  };

  test("the gate waits for the egg; a lost egg later awards 30 minutes (S)", () => {
    const t = toSeeking({ curse_egg_partner: 1, tb_2_3_5: 3 });
    eggCast(t);
    expect(instance(t)).toMatchObject({
      gate: { requirementId: "egg_acquired" },
      watch: { status: "pending_gate", failure: "member_abandoned_or_killed" },
    });
    expect(askCode(t)).toBe("error.curse_gate_open");
    clearGate(t);
    expect(askCode(t)).toBe("ok");
    ok(
      t,
      intent("ReportWatchFailure", { curseId: instance(t).id } as never),
      B1,
    );
    expect(run(t).scoring.awards.map((a) => a.amount)).toEqual([minutes(30)]);
  });

  test("E-41: it cannot be cast in the end game", () => {
    const t = toSeeking({ curse_egg_partner: 1, tb_2_3_5: 3 });
    drawAll(t);
    ok(t, intent("DeclareEndGame", { hidingSpot: null }));
    expect(
      code(
        t,
        cast(card(t, "curse_egg_partner"), {
          discard: { cardIds: [card(t, "tb_2_3_5"), card(t, "tb_2_3_5", 1)] },
        }),
      ),
    ).toBe("error.curse_not_in_end_game");
  });

  test("E-20: the egg needs its own 2 L and its own lemon", () => {
    const t = toSeeking({
      curse_egg_partner: 1,
      curse_water_weight: 1,
      curse_lemon_phylactery: 1,
      curse_zoologist: 1,
      tb_2_3_5: 2,
      veto: 1,
    });
    eggCast(t);
    // Humans only until the egg is in play: B1, B2 and C1.
    expect(instance(t).gate!.subjects).toBe(3);
    clearGate(t);
    ok(t, cast(card(t, "curse_water_weight")));
    expect(instance(t, 1).gate!.subjects).toBe(4);
    clearGate(t, PHOTO, 1);
    ok(
      t,
      cast(card(t, "curse_lemon_phylactery"), {
        discard: { cardIds: [card(t, "veto")] },
      }),
    );
    expect(instance(t, 2).gate!.subjects).toBe(4);
    // minSeekers still counts humans (E-19), and Zoologist counts three.
    clearGate(t, PHOTO, 2);
    expect(instance(t).status).toBe("active");
  });

  test("once the egg is lost, later requirements count the humans again", () => {
    const t = toSeeking({
      curse_egg_partner: 1,
      curse_zoologist: 1,
      tb_2_3_5: 2,
    });
    eggCast(t);
    clearGate(t);
    ok(
      t,
      intent("ReportWatchFailure", { curseId: instance(t).id } as never),
      B1,
    );
    expect(instance(t).status).toBe("ended");
    ok(
      t,
      cast(card(t, "curse_zoologist"), { evidence: PHOTO, record: "fish" }),
    );
    expect(instance(t, 1).gate!.subjects).toBe(3);
  });
});

describe("Distant Cuisine", () => {
  test("the hider asserts the restaurant and names the country, which is public", () => {
    const t = toSeeking({ curse_distant_cuisine: 1 });
    drawAll(t);
    const id = card(t, "curse_distant_cuisine");
    expect(code(t, cast(id, { params: { country: "Japan" } }))).toBe(
      "error.curse_condition_assertion_required",
    );
    const assertions = ["hider_at_foreign_restaurant"];
    expect(code(t, cast(id, { assertions }))).toBe(
      "error.curse_country_required",
    );
    expect(code(t, cast(id, { assertions, params: { country: " " } }))).toBe(
      "error.curse_country_required",
    );
    ok(t, cast(id, { assertions, params: { country: "Japan" } }));
    expect(instance(t).params).toEqual({ country: "Japan" });
    expect(askCode(t)).toBe("error.curse_gate_open");
  });

  test("the seekers clear it with a photo or a text naming their restaurant's country", () => {
    const t = toSeeking({ curse_distant_cuisine: 1 });
    castWith(t, "curse_distant_cuisine", {
      assertions: ["hider_at_foreign_restaurant"],
      params: { country: "Peru" },
    });
    expect(claim(t, [{ kind: "link", ref: "x" }]).ok).toBe(false);
    clearGate(t, [{ kind: "text", ref: "Chile" }]);
    expect(askCode(t)).toBe("ok");
  });
});

describe("Labyrinth and Bird Guide", () => {
  test("Labyrinth: the maze time is recorded, a late cast is flagged", () => {
    const t = toSeeking({ curse_labyrinth: 1 });
    drawAll(t);
    const id = card(t, "curse_labyrinth");
    ok(t, intent("StartCurseCost", { cardId: id }));
    t.sim.advance(minutes(11));
    ok(t, cast(id, { evidence: PHOTO }));
    expect(instance(t).cost.costTimer).toEqual({
      elapsed: minutes(11),
      exceeded: true,
    });
    expect(instance(t).gate!.requirementId).toBe("labyrinth_solved");
    clearGate(t);
    expect(askCode(t)).toBe("ok");
  });

  test("Bird Guide: the filmed time is the target, within the cost timer", () => {
    const t = toSeeking({ curse_bird_guide: 1 }, { size: "M" });
    drawAll(t);
    const id = card(t, "curse_bird_guide");
    ok(t, intent("StartCurseCost", { cardId: id }));
    t.sim.advance(minutes(2));
    expect(code(t, cast(id, { evidence: VIDEO, record: 601 }))).toBe(
      "error.curse_record_exceeds_timer",
    );
    ok(t, cast(id, { evidence: VIDEO, record: 90 }));
    expect(instance(t).cost.record).toBe(90);
    expect(claim(t, PHOTO).ok).toBe(false);
    clearGate(t, VIDEO);
    expect(askCode(t)).toBe("ok");
  });
});

describe("Lemon Phylactery", () => {
  const lemon = (t: T) => {
    drawAll(t);
    return ok(
      t,
      cast(card(t, "curse_lemon_phylactery"), {
        discard: { cardIds: [card(t, "veto")] },
      }),
    );
  };

  test("a lemon each before asking; a detached lemon awards 30 minutes (S)", () => {
    const t = toSeeking({ curse_lemon_phylactery: 1, veto: 1 });
    lemon(t);
    expect(instance(t)).toMatchObject({
      gate: { subjects: 3, requirementId: "lemon_attached" },
      watch: { status: "pending_gate", award: minutes(30) },
    });
    expect(askCode(t)).toBe("error.curse_gate_open");
    expect(
      code(
        t,
        intent("ReportWatchFailure", { curseId: instance(t).id } as never),
        B1,
      ),
    ).toBe("error.curse_watch_inactive");
    clearGate(t);
    expect(askCode(t)).toBe("ok");
    ok(
      t,
      intent("ReportWatchFailure", { curseId: instance(t).id } as never),
      C1,
    );
    expect(run(t).scoring.awards.map((a) => a.amount)).toEqual([minutes(30)]);
    expect(code(t, intent("ReportWatchFailure", { curseId: "x" } as never), B1))
      .toBe("error.unknown_curse");
  });

  test("it must be paid with a power-up and cannot be cast in the end game", () => {
    const t = toSeeking({ curse_lemon_phylactery: 1, veto: 1, tb_2_3_5: 1 });
    drawAll(t);
    const id = card(t, "curse_lemon_phylactery");
    expect(
      code(t, cast(id, { discard: { cardIds: [card(t, "tb_2_3_5")] } })),
    ).toBe("error.curse_discard_ineligible");
    ok(t, intent("DeclareEndGame", { hidingSpot: null }));
    expect(code(t, cast(id, { discard: { cardIds: [card(t, "veto")] } }))).toBe(
      "error.curse_not_in_end_game",
    );
  });
});

describe("Ransom Note", () => {
  const ransom = (t: T) => {
    drawAll(t);
    const id = card(t, "curse_ransom_note");
    ok(t, intent("StartCurseCost", { cardId: id }));
    return ok(t, cast(id, { evidence: PHOTO }));
  };

  test("the cost photo is required and the card must be cast at once", () => {
    const t = toSeeking({
      curse_ransom_note: 1,
      curse_right_turn: 1,
      tb_2_3_5: 2,
    });
    drawAll(t);
    const id = card(t, "curse_ransom_note");
    expect(code(t, cast(id, { evidence: PHOTO }))).toBe(
      "error.curse_cost_not_started",
    );
    ok(t, intent("StartCurseCost", { cardId: id }));
    // Nothing else can be cast while the cost is open.
    expect(
      code(
        t,
        cast(card(t, "curse_right_turn"), {
          discard: { cardIds: [card(t, "tb_2_3_5")] },
        }),
      ),
    ).toBe("error.curse_cast_in_progress");
    expect(code(t, cast(id, { evidence: [] }))).toBe(
      "error.curse_evidence_required",
    );
    ok(t, cast(id, { evidence: PHOTO }));
  });

  test("the next question needs a photo of the note, then the curse is over", () => {
    const t = toSeeking({ curse_ransom_note: 1 });
    ransom(t);
    const id = instance(t).id;
    expect(askCode(t)).toBe("error.curse_constraint_unmet");
    expect(
      code(t, intent("SatisfyCurseConstraint", { curseId: id } as never), B1),
    ).toBe("error.curse_evidence_required");
    ok(
      t,
      intent(
        "SatisfyCurseConstraint",
        { curseId: id, evidence: PHOTO } as never,
      ),
      B2,
    );
    expect(askCode(t)).toBe("ok");
    expect(instance(t)).toMatchObject({
      status: "ended",
      endReason: "counter_exhausted",
    });
    answer(t);
    expect(askCode(t, "radar.r2")).toBe("ok");
  });

  test("E-2: a pending question is answered normally; the lock holds until the next ask", () => {
    const t = toSeeking({ curse_ransom_note: 1, curse_zoologist: 1 });
    drawAll(t);
    expect(askCode(t)).toBe("ok");
    const id = card(t, "curse_ransom_note");
    ok(t, intent("StartCurseCost", { cardId: id }));
    ok(t, cast(id, { evidence: PHOTO }));
    answer(t);
    expect(
      code(
        t,
        cast(card(t, "curse_zoologist"), { evidence: PHOTO, record: "bird" }),
      ),
    ).toBe("error.curse_lock_held");
  });
});

describe("the catalog", () => {
  test("every base curse that gates or constrains is a gating curse", () => {
    const gating = [
      "curse_zoologist",
      "curse_unguided_tourist",
      "curse_endless_tumble",
      "curse_hidden_hangman",
      "curse_mediocre_travel_agent",
      "curse_luxury_car",
      "curse_bridge_troll",
      "curse_water_weight",
      "curse_cairn",
      "curse_impressionable_consumer",
      "curse_egg_partner",
      "curse_distant_cuisine",
      "curse_labyrinth",
      "curse_bird_guide",
      "curse_lemon_phylactery",
      "curse_ransom_note",
    ];
    for (const id of gating) expect(baseCard(id)!.lock).toBe("gating");
  });
});
