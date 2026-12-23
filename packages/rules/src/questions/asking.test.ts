// Ask validation, disabled reasons, repeat cost and the two-phase thermometer
// (01 §2.5, §4.1, §4.3, §4.4.4, §4.5).
import { FakeClock, minutes } from "@jetlag/time";
import { describe, expect, test } from "vitest";
import { questionGate } from "../run/machine.ts";
import { createPlayMachine } from "../run/machine.ts";
import { initialGameState } from "../game/state.ts";
import { defaultRunSettings, initialPlayState } from "../run/state.ts";
import { Simulation } from "../simulation.ts";
import { composer, isFixUsable } from "./rules.ts";
import {
  A,
  A2,
  ask,
  askCode,
  askOk,
  B,
  B1,
  C,
  code,
  fixAt,
  HIDER,
  HOST,
  intent,
  last,
  now,
  ok,
  pause,
  questions,
  resume,
  roster,
  run,
  seekStart,
  send,
  sendComputed,
  sendOk,
  setup,
  SPEC,
  T0,
  toSeeking,
  ZONE,
} from "./scenario.ts";

describe("without ports", () => {
  test("question intents are rejected", () => {
    const sim = new Simulation(
      createPlayMachine({ center: () => null, distanceMeters: () => 0 }),
      initialPlayState(
        initialGameState({
          roster,
          timeZone: ZONE,
          schedule: [],
          hardOutAt: null,
          hardOutRunPolicy: "score_as_found",
        }),
        defaultRunSettings("S", "metric"),
      ),
      new FakeClock(T0),
    );
    expect(code(sim, intent("CancelThermometer"), B1)).toBe(
      "error.questions_unavailable",
    );
  });
});

describe("asking", () => {
  test("a radar question: QuestionAsked, then a hider-only computation", () => {
    const t = toSeeking();
    t.clock.set(seekStart(t).add(minutes(1)));
    expect(askOk(t, "radar.r1")).toEqual(["QuestionAsked", "AnswerComputed"]);
    expect(last(t.sim)).toMatchObject({
      id: "run-1-q1",
      catalogId: "radar.r1",
      category: "radar",
      answerSource: "computed",
      askedBy: B1,
      askLocationManual: false,
      repetition: 1,
      status: "pending",
      outcome: null,
      seekerSideFacts: { nearest: "near-radar.r1" },
      computation: { status: "ok", answer: { kind: "yes" } },
    });
    expect(last(t.sim).deadline).toMatchObject({
      startedAt: now(t),
      duration: minutes(5),
    });
    const [asked, computed] = t.sim.events.slice(-2);
    expect(asked!.visibility).toBe("public");
    expect(computed!.visibility).toBe("hider_team");
  });

  test("a photo question has no computation; its deadline follows the size", () => {
    const l = toSeeking({ size: "L" });
    expect(askOk(l, "photo.tree")).toEqual(["QuestionAsked"]);
    expect(last(l.sim)).toMatchObject({
      answerSource: "human",
      deadline: { duration: minutes(20) },
      seekerSideFacts: {},
    });
    const s = toSeeking();
    askOk(s, "photo.tree");
    expect(last(s.sim).deadline.duration).toEqual(minutes(10));
  });

  test("a computation exists even without a hider fix", () => {
    const t = toSeeking();
    askOk(t, "radar.r1", { hiderFix: null });
    expect(last(t.sim).computation).toMatchObject({
      status: "location_missing",
      answer: null,
    });
    const s = toSeeking();
    askOk(s, "radar.r1", {
      hiderFix: fixAt(now(s).subtract(minutes(5)), { lat: 47, lon: 8 }),
    });
    expect(last(s.sim).computation).toMatchObject({
      status: "location_stale",
      answer: null,
    });
  });

  test("only seekers ask", () => {
    const t = toSeeking();
    expect(askCode(t, "radar.r1", {}, HOST)).toBe("error.not_a_seeker");
    expect(askCode(t, "radar.r1", {}, A2)).toBe("error.not_a_seeker");
    expect(askCode(t, "radar.r1", {}, SPEC)).toBe("error.not_a_player");
    expect(questions(t.sim)).toHaveLength(0);
  });

  test("not during planning or the hiding period (E-39)", () => {
    const t = setup();
    ok(
      t.sim,
      intent("StartGame", {
        hidingOrder: [A, B, C],
        rngSeedCommitment: "abc",
        startLocation: null,
      }),
      HOST,
    );
    expect(askCode(t, "radar.r1")).toBe("error.run_not_seeking");
    ok(t.sim, intent("StartHidingPeriod"), HOST);
    expect(askCode(t, "radar.r1")).toBe("error.run_not_seeking");
    const thermometer = t.sim.submit(
      intent("StartThermometer", {
        catalogId: "thermometer.t1",
        startFix: fixAt(now(t), HIDER),
        manualPin: false,
      }),
      B1,
    );
    expect(!thermometer.ok && thermometer.error.code).toBe(
      "error.run_not_seeking",
    );
  });

  test("one question at a time; the next one may follow while rewarding (§2.5)", () => {
    const t = toSeeking();
    askOk(t, "radar.r1");
    expect(askCode(t, "radar.r2")).toBe("error.question_pending");
    sendOk(sendComputed(t));
    expect(last(t.sim).status).toBe("rewarding");
    expect(askOk(t, "radar.r2")).toEqual(["QuestionAsked", "AnswerComputed"]);
  });

  test("size availability", () => {
    const t = toSeeking();
    expect(askCode(t, "tentacle.museums")).toBe(
      "error.question_unavailable_size",
    );
    expect(askCode(t, "nope.nope")).toBe("error.unknown_question");
    const m = toSeeking({ size: "M" });
    expect(askOk(m, "tentacle.museums")).toEqual([
      "QuestionAsked",
      "AnswerComputed",
    ]);
  });

  test("a question whose layer is not on the map is disabled (§4.1, E-60)", () => {
    const t = toSeeking();
    t.geo.missingLayers.add("museum");
    expect(askCode(t, "matching.museum")).toEqual("error.layer_unavailable");
    const r = ask(t, "matching.museum");
    expect(!r.ok && r.error.params).toEqual({ layer: "museum" });
    expect(askOk(t, "matching.hospital")).toContain("QuestionAsked");
  });

  test("the ask fix must be fresh, else a flagged manual pin (R11)", () => {
    const t = toSeeking();
    const old = fixAt(now(t).subtract(minutes(2)), { lat: 47, lon: 8.001 });
    expect(askCode(t, "radar.r1", { askFix: old })).toBe(
      "error.ask_fix_unusable",
    );
    const blurry = fixAt(now(t), { lat: 47, lon: 8.001 }, 80);
    expect(askCode(t, "radar.r1", { askFix: blurry })).toBe(
      "error.ask_fix_unusable",
    );
    askOk(t, "radar.r1", { askFix: old, manualPin: true });
    expect(last(t.sim).askLocationManual).toBe(true);
    expect(t.sim.events.find((e) => e.type === "QuestionAsked")!.payload)
      .toMatchObject({ askLocationManual: true });
  });

  test("a queued ask is judged by the tap time of its fix, not receipt (§8.6)", () => {
    const t = toSeeking();
    const tapped = now(t).subtract(minutes(10));
    askOk(t, "radar.r1", {
      askFix: fixAt(tapped, { lat: 47, lon: 8.001 }),
      clientCreatedAt: tapped.add(Temporal.Duration.from({ seconds: 5 })),
    });
    expect(last(t.sim).askedAt).toEqual(now(t));
  });

  test("fix usability bounds are inclusive", () => {
    const at = T0.add(minutes(10));
    const p = { lat: 47, lon: 8 };
    expect(isFixUsable(fixAt(at.subtract(minutes(1)), p, 50), at)).toBe(true);
    expect(
      isFixUsable(
        fixAt(at.subtract(minutes(1)).subtract({ milliseconds: 1 }), p),
        at,
      ),
    ).toBe(false);
    expect(isFixUsable(fixAt(at, p, 50.1), at)).toBe(false);
    expect(isFixUsable(fixAt(at.add(minutes(1)), p), at)).toBe(true);
    expect(isFixUsable(fixAt(at, { lat: 91, lon: 0 }), at)).toBe(false);
  });

  test("curse hooks can ban questions and gate asking", () => {
    const t = toSeeking({
      hooks: {
        banned: (_s, def) => def.id === "radar.r2",
        askGate: ({ def }) =>
          def.category === "photo" ? { code: "error.category_disabled" } : null,
      },
    });
    expect(askCode(t, "radar.r2")).toBe("error.question_banned");
    expect(askCode(t, "photo.tree")).toBe("error.category_disabled");
    expect(askOk(t, "radar.r1")).toContain("QuestionAsked");
  });

  test("radar.choose takes a distance in the room's units", () => {
    const t = toSeeking();
    expect(askCode(t, "radar.choose")).toBe("error.custom_radius_required");
    expect(
      askCode(t, "radar.choose", { customRadius: { unit: "mi", value: 3 } }),
    ).toBe("error.custom_radius_invalid");
    expect(
      askCode(t, "radar.choose", { customRadius: { unit: "km", value: 0 } }),
    ).toBe("error.custom_radius_invalid");
    askOk(t, "radar.choose", { customRadius: { unit: "km", value: 3 } });
    expect(last(t.sim).customRadius).toEqual({ unit: "km", value: 3 });
    expect(last(t.sim).computation!.answer).toEqual({ kind: "yes" });
  });

  test("Transit Line needs moving transit and a route pattern (§8.1 K)", () => {
    const t = toSeeking();
    expect(askCode(t, "matching.transit_line")).toBe(
      "error.needs_moving_transit",
    );
    expect(
      askCode(t, "matching.transit_line", { transitOverride: true }),
    ).toBe("error.route_pattern_required");
    askOk(t, "matching.transit_line", {
      transitOverride: true,
      routePattern: "U3 north",
    });
    expect(last(t.sim)).toMatchObject({ routePattern: "U3 north" });
    expect(t.sim.events.at(-2)!.payload).toMatchObject({
      transitOverride: true,
    });
    const s = toSeeking();
    s.geo.transit = { onMovingTransit: true, routePattern: "S2 east" };
    askOk(s, "matching.transit_line");
    expect(last(s.sim)).toMatchObject({ routePattern: "S2 east" });
    expect(s.sim.events.at(-2)!.payload).toMatchObject({
      transitOverride: false,
    });
  });

  test("a paused game rejects asks and answers (§8.6)", () => {
    const t = toSeeking();
    askOk(t, "radar.r1");
    pause(t);
    expect(askCode(t, "radar.r2")).toBe("error.game_paused");
    expect(
      send(t, {
        how: "computed",
        answerFix: fixAt(now(t), { lat: 47, lon: 8 }),
      }).ok,
    )
      .toBe(false);
    resume(t);
    expect(run(t.sim).questions).toHaveLength(1);
  });
});

describe("the composer (§4.1, §4.5)", () => {
  test("lists the size's questions with their disabled reasons", () => {
    const t = toSeeking();
    t.geo.missingLayers.add("museum");
    const gate = questionGate(t.sim.state, now(t));
    const entries = composer(t.sim.state, t.ports, now(t), gate);
    expect(entries).toHaveLength(58);
    const reason = (id: string) =>
      entries.find((e) => e.def.id === id)!.disabled;
    expect(reason("radar.r1")).toBeNull();
    expect(reason("matching.museum")).toEqual({
      code: "error.layer_unavailable",
      params: { layer: "museum" },
    });
    expect(entries.find((e) => e.def.id === "tentacle.museums"))
      .toBeUndefined();

    askOk(t, "radar.r1");
    const busy = composer(t.sim.state, t.ports, now(t), gate);
    expect(busy.every((e) => e.disabled !== null)).toBe(true);
    expect(busy.find((e) => e.def.id === "radar.r2")!.disabled!.code).toBe(
      "error.question_pending",
    );
  });

  test("shows the repeat cost before sending", () => {
    const t = toSeeking();
    askOk(t, "radar.r1");
    sendOk(sendComputed(t));
    const entries = composer(t.sim.state, t.ports, now(t), null);
    expect(entries.find((e) => e.def.id === "radar.r1")!.repetition).toBe(2);
    expect(entries.find((e) => e.def.id === "radar.r2")!.repetition).toBe(1);
  });
});

describe("repeat cost (§4.5)", () => {
  test("every ask of the same question repeats the reward step", () => {
    const t = toSeeking();
    askOk(t, "matching.museum");
    sendOk(sendComputed(t));
    t.sim.advance(minutes(1));
    askOk(t, "matching.museum");
    expect(last(t.sim).repetition).toBe(2);
    sendOk(sendComputed(t));
    const rewards = t.sim.events.filter((e) =>
      e.type === "QuestionRewardEarned"
    );
    expect(
      rewards.map((e) => (e.payload as unknown as { steps: unknown[] }).steps),
    )
      .toEqual([
        [{ draw: 3, keep: 1 }],
        [{ draw: 3, keep: 1 }, { draw: 3, keep: 1 }],
      ]);
  });

  test("a vetoed question counts as asked", () => {
    const t = toSeeking();
    askOk(t, "matching.zoo");
    ok(
      t.sim,
      intent("ApplyVeto", { questionId: last(t.sim).id, cardId: "veto-1" }),
      "system",
    );
    askOk(t, "matching.zoo");
    expect(last(t.sim).repetition).toBe(2);
  });

  test("a late answer counts too, but earns nothing", () => {
    const t = toSeeking();
    askOk(t, "radar.r1");
    t.sim.advance(minutes(6));
    sendOk(sendComputed(t));
    expect(last(t.sim)).toMatchObject({
      outcome: "answered_late",
      status: "closed",
    });
    askOk(t, "radar.r1");
    expect(last(t.sim).repetition).toBe(2);
  });

  test("counters reset each run", () => {
    const t = toSeeking();
    askOk(t, "radar.r1");
    sendOk(sendComputed(t));
    // The next run starts empty.
    ok(t.sim, intent("ClaimFound"), B1);
    ok(t.sim, intent("ConfirmFound"), HOST);
    ok(t.sim, intent("ScoreRun"), "system");
    expect(run(t.sim).id).toBe("run-2");
    expect(run(t.sim).questions).toHaveLength(0);
  });
});

describe("the thermometer is two phases (§4.4.4)", () => {
  const start = { lat: 47, lon: 7.99 };
  const end = { lat: 47, lon: 8.005 };

  const startThermometer = (
    t: ReturnType<typeof toSeeking>,
    catalogId = "thermometer.t1",
    extra: Record<string, unknown> = {},
  ) =>
    t.sim.submit(
      intent("StartThermometer", {
        catalogId,
        startFix: fixAt(now(t), start),
        manualPin: false,
        ...extra,
      } as never),
      B1,
    );

  test("start, travel, then ask with the end pin", () => {
    const t = toSeeking();
    const s = startThermometer(t);
    expect(s.ok && s.events.map((e) => e.type)).toEqual(["ThermometerStarted"]);
    expect(run(t.sim).thermometer).toMatchObject({
      catalogId: "thermometer.t1",
    });
    // Not pending: other questions may be asked while travelling (Q-RULE-11).
    askOk(t, "radar.r1");
    sendOk(sendComputed(t));
    expect(run(t.sim).thermometer).not.toBeNull();

    t.sim.advance(minutes(3));
    expect(
      askOk(t, "thermometer.t1", { askFix: fixAt(now(t), end) }),
    ).toEqual(["QuestionAsked", "AnswerComputed"]);
    expect(run(t.sim).thermometer).toBeNull();
    expect(last(t.sim)).toMatchObject({
      catalogId: "thermometer.t1",
      thermometer: { startManual: false, endManual: false },
      computation: { answer: { kind: "hotter" } },
    });
    expect(last(t.sim).askLocation).toMatchObject(end);
  });

  test("the answer uses the hider's location at answer time, not the pins' time", () => {
    const t = toSeeking();
    startThermometer(t);
    askOk(t, "thermometer.t1", { askFix: fixAt(now(t), end) });
    // The hider moved next to the start pin by the time of Send.
    sendOk(
      send(t, { how: "computed", answerFix: fixAt(now(t), start) }),
    );
    expect(last(t.sim).answer!.answer).toEqual({ kind: "colder" });
  });

  test("rejections", () => {
    const t = toSeeking();
    expect(askCode(t, "thermometer.t1", { askFix: fixAt(now(t), end) })).toBe(
      "error.thermometer_not_started",
    );
    expect(startThermometer(t, "radar.r1").ok).toBe(false);
    const stale = startThermometer(t, "thermometer.t1", {
      startFix: fixAt(now(t).subtract(minutes(3)), start),
    });
    expect(!stale.ok && stale.error.code).toBe("error.ask_fix_unusable");
    expect(startThermometer(t).ok).toBe(true);
    const again = startThermometer(t);
    expect(!again.ok && again.error.code).toBe("error.thermometer_open");
    // Started t1, asked t2.
    expect(askCode(t, "thermometer.t2", { askFix: fixAt(now(t), end) })).toBe(
      "error.thermometer_not_started",
    );
    // 76 m is far less than 1 km.
    expect(askCode(t, "thermometer.t1")).toBe("error.thermometer_too_short");
    // The hider team does not travel.
    const hider = t.sim.submit(
      intent("StartThermometer", {
        catalogId: "thermometer.t1",
        startFix: fixAt(now(t), start),
        manualPin: false,
      }),
      HOST,
    );
    expect(!hider.ok && hider.error.code).toBe("error.not_a_seeker");
  });

  test("t3 does not exist in a small game", () => {
    const t = toSeeking();
    const r = startThermometer(t, "thermometer.t3");
    expect(!r.ok && r.error.code).toBe("error.question_unavailable_size");
  });

  test("manual pins are flagged", () => {
    const t = toSeeking();
    startThermometer(t, "thermometer.t1", {
      startFix: fixAt(now(t).subtract(minutes(9)), start),
      manualPin: true,
    });
    askOk(t, "thermometer.t1", { askFix: fixAt(now(t), end) });
    expect(last(t.sim).thermometer).toMatchObject({ startManual: true });
  });

  test("cancel", () => {
    const t = toSeeking();
    startThermometer(t);
    expect(
      ok(t.sim, intent("CancelThermometer"), B1),
    ).toEqual(["ThermometerCancelled"]);
    expect(run(t.sim).thermometer).toBeNull();
    expect(code(t.sim, intent("CancelThermometer"), B1)).toBe(
      "error.no_open_thermometer",
    );
  });

  test("a thermometer asked while another question is pending is refused", () => {
    const t = toSeeking();
    startThermometer(t);
    askOk(t, "radar.r1");
    expect(askCode(t, "thermometer.t1", { askFix: fixAt(now(t), end) })).toBe(
      "error.question_pending",
    );
  });
});
