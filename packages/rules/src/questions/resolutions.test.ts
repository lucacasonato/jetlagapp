// Veto, Randomize and the automatic outcomes from curses (01 §2.5, §4.6, E-11,
// E-25, E-53, E-54). The card plays themselves come with RULES-08; these tests
// drive the question side through the system intents.
import { minutes } from "@jetlag/time";
import { describe, expect, test } from "vitest";
import {
  askOk,
  B1,
  code,
  eventsOf,
  fixAt,
  HIDER,
  intent,
  last,
  now,
  ok,
  questions,
  run,
  sendComputed,
  sendOk,
  toSeeking,
} from "./scenario.ts";
import { randomizePool } from "./rules.ts";

type T = ReturnType<typeof toSeeking>;

const veto = (t: T, cardId: string | null = "card-1") =>
  t.sim.submit(
    intent("ApplyVeto", { questionId: last(t.sim).id, cardId }),
    "system",
  );

const randomize = (
  t: T,
  pick: string,
  extra: Record<string, unknown> = {},
  actor: "system" | typeof B1 = "system",
) =>
  t.sim.submit(
    intent("ApplyRandomize", {
      questionId: last(t.sim).id,
      via: "card",
      cardId: "card-2",
      pick,
      hiderFix: fixAt(now(t), HIDER),
      ...extra,
    } as never),
    actor,
  );

const pool = (t: T) =>
  randomizePool(t.sim.state, run(t.sim), last(t.sim), t.ports);

describe("veto", () => {
  test("closes a pending question with no reward", () => {
    const t = toSeeking();
    askOk(t, "radar.r1");
    t.sim.advance(minutes(2));
    const r = veto(t);
    expect(r.ok && r.events.map((e) => [e.type, e.visibility])).toEqual([
      ["QuestionVetoed", "hider_team"],
    ]);
    expect(last(t.sim)).toMatchObject({ status: "closed", outcome: "vetoed" });
    expect(eventsOf(t.sim, "QuestionRewardEarned")).toHaveLength(0);
    // The deadline is gone, and the next question may be asked.
    expect(t.sim.nextDeadline()).toBeUndefined();
    expect(askOk(t, "radar.r2")).toContain("QuestionAsked");
  });

  test("only for a pending question, only from the system", () => {
    const t = toSeeking();
    expect(
      code(
        t.sim,
        intent("ApplyVeto", { questionId: "run-1-q1" as never, cardId: null }),
        "system",
      ),
    ).toBe("error.unknown_question");
    askOk(t, "radar.r1");
    expect(
      code(
        t.sim,
        intent("ApplyVeto", { questionId: last(t.sim).id, cardId: null }),
        B1,
      ),
    ).toBe("error.system_only");
    sendOk(sendComputed(t));
    const late = veto(t);
    expect(!late.ok && late.error.code).toBe("error.question_not_open");
  });
});

describe("the Randomize pool (§4.6)", () => {
  test("same category, this size, not the original, not asked yet", () => {
    const t = toSeeking();
    askOk(t, "radar.r1");
    expect(pool(t)).toEqual([
      "radar.r2",
      "radar.r3",
      "radar.r4",
      "radar.r5",
      "radar.r6",
      "radar.r7",
      "radar.r8",
      "radar.r9",
    ]);
    veto(t);
    askOk(t, "radar.r2");
    // r1 was vetoed and counts as asked.
    expect(pool(t)).not.toContain("radar.r1");
    expect(pool(t)).not.toContain("radar.r2");
    expect(pool(t)).toHaveLength(7);
  });

  test("radar.choose only with the setting (E-54)", () => {
    const off = toSeeking();
    askOk(off, "radar.r1");
    expect(pool(off)).not.toContain("radar.choose");
    const on = toSeeking({ settings: { randomizeIncludesCustomRadar: true } });
    askOk(on, "radar.r1");
    expect(pool(on)).toContain("radar.choose");
    // A radar.choose original never leaves itself in.
    const choose = toSeeking({
      settings: { randomizeIncludesCustomRadar: true },
    });
    askOk(choose, "radar.choose", { customRadius: { unit: "km", value: 3 } });
    expect(pool(choose)).not.toContain("radar.choose");
    expect(pool(choose)).toHaveLength(9);
  });

  test("a layer missing on the map, a banned question, a transit line without a ride", () => {
    const t = toSeeking({
      hooks: { banned: (_s, def) => def.id === "matching.zoo" },
    });
    t.geo.missingLayers.add("hospital");
    askOk(t, "matching.museum");
    const p = pool(t);
    expect(p).not.toContain("matching.hospital");
    expect(p).not.toContain("matching.zoo");
    expect(p).not.toContain("matching.transit_line");
    expect(p).toContain("matching.library");
    t.geo.transit = { onMovingTransit: true, routePattern: "U3" };
    expect(pool(t)).toContain("matching.transit_line");
    t.geo.transit = { onMovingTransit: true, routePattern: null };
    expect(pool(t)).not.toContain("matching.transit_line");
  });

  test("an earlier answer takes a question out of the pool", () => {
    const t = toSeeking();
    askOk(t, "matching.zoo");
    sendOk(sendComputed(t));
    t.sim.advance(minutes(1));
    askOk(t, "matching.museum");
    expect(pool(t)).not.toContain("matching.zoo");
  });
});

describe("randomize", () => {
  test("replaces the question with a new full deadline (Q-RULE-8)", () => {
    const t = toSeeking();
    askOk(t, "radar.r1");
    const original = last(t.sim);
    t.sim.advance(minutes(3));
    const r = randomize(t, "radar.r5");
    expect(r.ok && r.events.map((e) => e.type)).toEqual([
      "QuestionRandomized",
      "QuestionAsked",
      "AnswerComputed",
    ]);
    expect(questions(t.sim)).toHaveLength(2);
    expect(questions(t.sim)[0]).toMatchObject({
      status: "closed",
      outcome: "randomized_away",
    });
    expect(last(t.sim)).toMatchObject({
      id: "run-1-q2",
      catalogId: "radar.r5",
      replacedQuestionId: original.id,
      askedBy: original.askedBy,
      askLocation: original.askLocation,
      repetition: 1,
      status: "pending",
      deadline: { startedAt: now(t), duration: minutes(5) },
      seekerSideFacts: { nearest: "near-radar.r5" },
    });
    expect(eventsOf(t.sim, "QuestionRandomized")[0]!.payload).toMatchObject({
      questionId: original.id,
      replacementId: "run-1-q2",
      via: "card",
      cardId: "card-2",
      pick: "radar.r5",
      poolSize: 8,
    });
    // The reminders restart from the new deadline.
    expect(t.sim.nextDeadline()).toEqual({
      at: now(t).add(minutes(3)),
      kind: "question_reminder",
    });
  });

  test("the original does not count as asked, the replacement does", () => {
    const t = toSeeking();
    askOk(t, "radar.r1");
    randomize(t, "radar.r5");
    sendOk(sendComputed(t));
    t.sim.advance(minutes(1));
    askOk(t, "radar.r1");
    expect(last(t.sim).repetition).toBe(1);
    sendOk(sendComputed(t));
    t.sim.advance(minutes(1));
    askOk(t, "radar.r5");
    expect(last(t.sim).repetition).toBe(2);
  });

  test("refused after the deadline, for a pick outside the pool, and for an empty pool", () => {
    const t = toSeeking();
    askOk(t, "radar.r1");
    const bad = randomize(t, "radar.r1");
    expect(!bad.ok && bad.error.code).toBe("error.randomize_pick_invalid");
    const other = randomize(t, "matching.museum");
    expect(!other.ok && other.error.code).toBe("error.randomize_pick_invalid");
    const notSystem = randomize(t, "radar.r2", {}, B1);
    expect(!notSystem.ok && notSystem.error.code).toBe("error.system_only");
    t.sim.advance(minutes(6));
    const late = randomize(t, "radar.r2");
    expect(!late.ok && late.error.code).toBe("error.response_window_closed");

    const empty = toSeeking({
      hooks: { banned: (_s, def) => def.id !== "radar.r1" },
    });
    askOk(empty, "radar.r1");
    const none = randomize(empty, "radar.r2");
    expect(!none.ok && none.error.code).toBe("error.randomize_pool_empty");
  });

  test("radar.choose needs the distance the seekers entered (E-53)", () => {
    const t = toSeeking({ settings: { randomizeIncludesCustomRadar: true } });
    askOk(t, "radar.r1");
    const missing = randomize(t, "radar.choose");
    expect(!missing.ok && missing.error.code).toBe(
      "error.custom_radius_required",
    );
    const wrong = randomize(t, "radar.choose", {
      customRadius: { unit: "mi", value: 2 },
    });
    expect(!wrong.ok && wrong.error.code).toBe("error.custom_radius_required");
    expect(
      randomize(t, "radar.choose", {
        customRadius: { unit: "km", value: 4 },
      }).ok,
    ).toBe(true);
    expect(last(t.sim)).toMatchObject({
      catalogId: "radar.choose",
      customRadius: { unit: "km", value: 4 },
    });
  });

  test("a physical die roll is recorded", () => {
    const t = toSeeking();
    askOk(t, "radar.r1");
    randomize(t, "radar.r3", { roll: 2 });
    expect(eventsOf(t.sim, "QuestionRandomized")[0]!.payload).toMatchObject({
      roll: 2,
    });
  });

  test("the replacement stays in the original's Trickster window (§4.8)", () => {
    const t = toSeeking({
      hooks: {
        onAsked: ({ replacedQuestionId }) =>
          replacedQuestionId === null ? { tricksterWindow: "curse-1" } : {},
      },
    });
    askOk(t, "radar.r1");
    randomize(t, "radar.r2");
    expect(last(t.sim).tricksterWindow).toBe("curse-1");
  });

  test("the replacement is checked against Gilded Inquiry (E-25)", () => {
    const t = toSeeking({
      hooks: {
        onAsked: ({ def }) =>
          def.id === "radar.r2" ? { autoOutcome: { kind: "gilded_veto" } } : {},
      },
    });
    askOk(t, "radar.r1");
    const r = randomize(t, "radar.r2");
    expect(r.ok && r.events.map((e) => e.type)).toEqual([
      "QuestionRandomized",
      "QuestionAsked",
      "QuestionAutoResolved",
    ]);
    expect(last(t.sim)).toMatchObject({
      outcome: "auto_vetoed",
      status: "closed",
    });
    expect(t.sim.nextDeadline()).toBeUndefined();
  });
});

describe("randomize a thermometer (E-11)", () => {
  const start = { lat: 47, lon: 7.99 };
  // 1.14 km from the start pin.
  const end = { lat: 47, lon: 8.005 };

  function started(catalogId: string, endFix = end) {
    const t = toSeeking();
    ok(
      t.sim,
      intent("StartThermometer", {
        catalogId,
        startFix: fixAt(now(t), start),
        manualPin: false,
      }),
      B1,
    );
    askOk(t, catalogId, { askFix: fixAt(now(t), endFix) });
    return t;
  }

  test("a longer one returns to travelling with the same start pin", () => {
    const t = started("thermometer.t1");
    const r = randomize(t, "thermometer.t2");
    expect(r.ok && r.events.map((e) => e.type)).toEqual([
      "QuestionRandomized",
      "ThermometerStarted",
    ]);
    expect(eventsOf(t.sim, "QuestionRandomized")[0]!.payload).toMatchObject({
      replacementId: null,
    });
    expect(run(t.sim).thermometer).toMatchObject({
      catalogId: "thermometer.t2",
      startFix: { lon: 7.99 },
    });
    expect(openIds(t)).toEqual([]);
    // The seekers keep travelling, then ask the new, longer one.
    askOk(t, "thermometer.t2", {
      askFix: fixAt(now(t), { lat: 47, lon: 8.1 }),
    });
    expect(last(t.sim)).toMatchObject({
      catalogId: "thermometer.t2",
      thermometer: { startFix: { lon: 7.99 } },
    });
  });

  test("a shorter one is answered with the existing pins", () => {
    const far = { lat: 47, lon: 8.1 };
    const t = started("thermometer.t2", far);
    const r = randomize(t, "thermometer.t1");
    expect(r.ok && r.events.map((e) => e.type)).toEqual([
      "QuestionRandomized",
      "QuestionAsked",
      "AnswerComputed",
    ]);
    expect(last(t.sim)).toMatchObject({
      catalogId: "thermometer.t1",
      thermometer: { startFix: { lon: 7.99 }, endFix: { lon: 8.1 } },
      status: "pending",
    });
    expect(run(t.sim).thermometer).toBeNull();
  });
});

function openIds(t: T) {
  return questions(t.sim).filter((q) => q.status === "pending").map((q) =>
    q.id
  );
}

describe("automatic outcomes from curses", () => {
  test("a Gilded or Void veto closes the question at once (§2.5)", () => {
    const t = toSeeking({
      hooks: {
        onAsked: ({ def }) =>
          def.id === "matching.zoo"
            ? { autoOutcome: { kind: "void_veto" } }
            : {},
      },
    });
    expect(askOk(t, "matching.zoo")).toEqual([
      "QuestionAsked",
      "QuestionAutoResolved",
    ]);
    expect(last(t.sim)).toMatchObject({
      outcome: "auto_vetoed",
      status: "closed",
    });
    expect(t.sim.nextDeadline()).toBeUndefined();
    askOk(t, "matching.zoo");
    expect(last(t.sim).repetition).toBe(2);
  });

  test("a Chasm roll replaces the question; the replacement is not rolled again", () => {
    const t = toSeeking({
      hooks: {
        // Asks every question, the replacement too.
        onAsked: () => ({
          autoOutcome: { kind: "chasm_randomized", pick: "radar.r4" },
        }),
      },
    });
    expect(askOk(t, "radar.r1")).toEqual([
      "QuestionAsked",
      "QuestionAutoResolved",
      "QuestionRandomized",
      "QuestionAsked",
      "AnswerComputed",
    ]);
    expect(questions(t.sim)[0]).toMatchObject({ outcome: "randomized_away" });
    expect(last(t.sim)).toMatchObject({
      catalogId: "radar.r4",
      replacedQuestionId: "run-1-q1",
      status: "pending",
    });
    expect(eventsOf(t.sim, "QuestionRandomized")[0]!.payload).toMatchObject({
      via: "chasm",
      cardId: null,
    });
  });
});
