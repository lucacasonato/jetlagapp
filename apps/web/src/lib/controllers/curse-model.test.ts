import {
  BASE_CARDS,
  type CardInstance,
  type CurseInstance,
  emptyDeck,
  type PlayState,
  type RunRecord,
} from "@jetlag/rules";
import { zTimeZone } from "@jetlag/time";
import { expect, test } from "vitest";
import { castableIn, deriveCast, deriveCurses } from "./curse-model.ts";
import { initialPlayStateOf, type RoomFacts } from "./room-facts.ts";

const facts: RoomFacts = {
  settings: {
    size: "M",
    units: "metric",
    expansion: false,
    timeZone: zTimeZone.parse("Europe/Monaco"),
    rotations: 1,
    announceEndGameToSeekers: false,
    inAppDice: true,
    schedule: { days: [], hardOutAt: null, hardOutRunPolicy: "score_as_found" },
  },
  mapVersionId: "mv_x",
  viewer: "mbr_a",
  teams: [{ id: "tem_1", name: "Reds", color: "red" }],
  members: [
    { membershipId: "mbr_a", displayName: "A", teamId: "tem_1", isHost: true },
  ],
  hidingOrder: ["tem_1"],
};

const T0 = Temporal.Instant.from("2026-06-01T10:00:00Z");
const card = (id: string, defId: string) => ({ id, defId }) as CardInstance;

const CURSES = BASE_CARDS.filter((c) => c.kind === "curse");

function run(
  hand: readonly CardInstance[],
  over: Partial<RunRecord> = {},
  instances: readonly CurseInstance[] = [],
  casting: RunRecord["curses"]["casting"] = null,
): PlayState {
  const record = {
    id: "run_1",
    phase: "seeking",
    questions: [],
    endGame: null,
    move: null,
    deck: { ...emptyDeck(), hand },
    curses: { instances, casting, diceRolls: 0 },
    ...over,
  } as unknown as RunRecord;
  return { ...initialPlayStateOf(facts), runs: [record] };
}

function instance(
  defId: string,
  over: Partial<CurseInstance> = {},
): CurseInstance {
  return {
    id: `curse-${defId}`,
    cardId: `card-${defId}`,
    defId,
    castAt: T0,
    status: "active",
    endedAt: null,
    endReason: null,
    params: {},
    cost: {
      evidence: [],
      record: null,
      dice: null,
      conditions: [],
      costTimer: null,
    },
    gate: null,
    timed: null,
    constraint: null,
    autoClear: null,
    watch: null,
    forfeit: null,
    persistent: false,
    subgame: null,
    special: null,
    cooldowns: [],
    attempts: [],
    rest: null,
    ...over,
  } as CurseInstance;
}

const gate = (over: Record<string, unknown> = {}) => ({
  blocks: ["questions"],
  requirementId: "luxury_car_pricier_photo",
  by: "seekers_claim_hider_confirms",
  evidenceKinds: ["photo"],
  dwell: null,
  attemptCooldown: null,
  status: "open",
  dwellStartedAt: null,
  claim: null,
  clearedAt: null,
  clearedVia: null,
  subjects: 1,
  ...over,
});

const ctx = { size: "M", clock: "active" } as const;
const now = T0.add({ minutes: 5 });

test("every base curse in the hand has a cast plan that says what it costs", () => {
  expect(CURSES.length).toBeGreaterThanOrEqual(24);
  for (const def of CURSES) {
    const state = run([card("c1", def.id)]);
    const model = deriveCast(state, ctx)!;
    const option = model.options[0]!;
    expect(option.card.id, def.id).toBe("c1");
    expect(option.castable, def.id).toEqual({ ok: true });
    const plan = option.plan;
    const costs = def.costs.map((c) => c.type);
    expect(plan.discard !== undefined, `${def.id} discard`).toBe(
      costs.some((c) => c.startsWith("discard")),
    );
    expect(plan.dice !== undefined, `${def.id} dice`).toBe(
      costs.includes("dice"),
    );
    expect(plan.physical !== undefined, `${def.id} physical`).toBe(
      costs.includes("physical"),
    );
    expect(plan.conditions.length, `${def.id} conditions`).toBe(
      costs.filter((c) => c === "condition").length,
    );
    expect(plan.homeAddress, def.id).toBe(costs.includes("share_home_address"));
    // The text of the curse and of its cost come from the catalog.
    expect(option.card.text, def.id).toMatchObject({
      key: `card.${def.id}.text`,
    });
  }
});

test("a discard cost lists the other cards and what each can pay", () => {
  const state = run([
    card("j", "curse_jammed_door"),
    card("t", "tb_2_3_5"),
    card("n", "x_nothing"),
    card("v", "veto"),
  ]);
  const plan = deriveCast(state, ctx)!.options.find((o) => o.card.id === "j")!
    .plan;
  expect(plan.discard!.constraint).toEqual({ type: "count", count: 2 });
  expect(plan.discard!.cards.map((c) => c.id)).toEqual(["t", "n", "v"]);
  // Nothing cards never pay a cost.
  expect(Object.keys(plan.discard!.ineligible)).toEqual(["n"]);
});

test("Spotty Memory takes a time bonus and nothing else", () => {
  const state = run([
    card("s", "curse_spotty_memory"),
    card("t", "tb_2_3_5"),
    card("v", "veto"),
  ]);
  const plan = deriveCast(state, ctx)!.options[0]!.plan;
  expect(plan.discard!.constraint).toEqual({ type: "count", count: 1 });
  expect(Object.keys(plan.discard!.ineligible)).toEqual(["v"]);
});

test("Drained Brain gives the hand and asks for the questions it bans", () => {
  const plan = deriveCast(run([card("d", "curse_drained_brain")]), ctx)!
    .options[0]!.plan;
  expect(plan.discardsHand).toBe(true);
  expect(plan.params).toEqual(["banned"]);
});

test("the cost of a Cairn starts first and then casts at once", () => {
  const state = run([card("k", "curse_cairn")]);
  const idle = deriveCast(state, ctx)!.options[0]!.plan;
  expect(idle.physical).toMatchObject({ immediate: true });
  expect(idle.started).toBe(false);

  const started = run([card("k", "curse_cairn")], {}, [], {
    castId: "cast_1",
    cardId: "k",
    defId: "curse_cairn",
    startedAt: T0,
    mustCastImmediately: true,
  } as never);
  const model = deriveCast(started, ctx)!;
  expect(model.casting).toBe("k");
  expect(model.options[0]!.plan).toMatchObject({
    started: true,
    startedAt: T0,
    mustCastImmediately: true,
  });
});

test("a cost in progress blocks every other curse", () => {
  const state = run(
    [card("k", "curse_cairn"), card("r", "curse_right_turn")],
    {},
    [],
    {
      castId: "cast_1",
      cardId: "k",
      defId: "curse_cairn",
      startedAt: T0,
      mustCastImmediately: true,
    } as never,
  );
  const model = deriveCast(state, ctx)!;
  expect(castableIn(model, "k")).toEqual({ ok: true });
  expect(castableIn(model, "r")).toMatchObject({ ok: false });
});

test("a curse that blocks keeps every other curse from being cast", () => {
  const blocking = instance("curse_luxury_car", {
    gate: gate() as never,
  });
  const state = run([card("r", "curse_right_turn")], {}, [blocking]);
  const model = deriveCast(state, ctx)!;
  expect(castableIn(model, "r")).toMatchObject({
    ok: false,
    reason: { key: "game.cast.reason.blocked" },
  });
  // A cleared gate lets go.
  const cleared = instance("curse_luxury_car", {
    gate: gate({ status: "cleared" }) as never,
  });
  expect(
    castableIn(
      deriveCast(run([card("r", "curse_right_turn")], {}, [cleared]), ctx),
      "r",
    ),
  ).toEqual({ ok: true });
});

test("the end game and a pause stop a cast, and say so", () => {
  const endGame = run([card("e", "curse_egg_partner")], {
    endGame: { startedAt: T0 } as never,
  });
  expect(castableIn(deriveCast(endGame, ctx), "e")).toMatchObject({
    ok: false,
    reason: { key: "game.cast.reason.endGame" },
  });
  expect(
    castableIn(
      deriveCast(run([card("r", "curse_right_turn")]), {
        size: "M",
        clock: "paused",
      }),
      "r",
    ),
  ).toMatchObject({ ok: false, reason: { key: "game.hand.reason.paused" } });
  expect(
    castableIn(
      deriveCast(
        run([card("r", "curse_right_turn")], { phase: "hiding_period" }),
        ctx,
      ),
      "r",
    ),
  ).toMatchObject({ ok: false });
});

test("a timed curse shows its time left and its rule", () => {
  const timed = instance("curse_right_turn", {
    timed: {
      timer: {
        startedAt: T0,
        duration: Temporal.Duration.from({ minutes: 40 }),
      },
      ruleId: "right_turn_only",
      cooldown: null,
      expired: false,
    } as never,
  });
  const model = deriveCurses(run([], {}, [timed]), { size: "M", now });
  const view = model.curses[0]!;
  expect(view.state).toBe("active");
  expect(view.live).toBe(true);
  expect(view.timers).toHaveLength(1);
  expect(view.timers[0]!.deadline.toString()).toBe(
    T0.add({ minutes: 40 }).toString(),
  );
  expect(view.effects[0]).toMatchObject({ key: "effect.right_turn_only" });
  expect(view.handle.gate).toBeUndefined();
  expect(model.blocking).toBeUndefined();
  expect(model.strip[0]).toMatchObject({
    kind: "curse",
    blocking: false,
  });
});

test("a gate that is open blocks, and says what clears it", () => {
  const open = instance("curse_luxury_car", { gate: gate() as never });
  const model = deriveCurses(run([], {}, [open]), { size: "M", now });
  const view = model.curses[0]!;
  expect(view.state).toBe("activeBlocking");
  expect(view.blocks).toEqual(["questions"]);
  expect(model.blocking?.id).toBe(view.id);
  expect(view.handle.gate).toMatchObject({
    status: "open",
    evidence: ["photo"],
    requirement: { key: "clear.luxury_car_pricier_photo.requirement" },
    blocked: undefined,
  });
  expect(model.strip[0]).toMatchObject({ blocking: true });
});

test("a claim waits for the hider and counts down to its own confirmation", () => {
  const claimed = instance("curse_luxury_car", {
    gate: gate({
      status: "claimed",
      claim: {
        attemptId: "a1",
        at: T0,
        graceExtension: Temporal.Duration.from({ seconds: 0 }),
      },
    }) as never,
    attempts: [{
      id: "a1",
      at: T0,
      by: "mbr_b",
      evidence: [{ kind: "photo", ref: "med_1" }],
      outcome: "pending_review",
    }] as never,
  });
  const view = deriveCurses(run([], {}, [claimed]), {
    size: "M",
    now: T0.add({ minutes: 1 }),
  }).curses[0]!;
  expect(view.state).toBe("awaitingVerification");
  expect(view.claim).toMatchObject({ attemptId: "a1", by: "mbr_b" });
  expect(view.claim!.evidence[0]).toMatchObject({
    kind: "photo",
    ref: "med_1",
  });
  expect(view.claim!.autoConfirm!.deadline.toString()).toBe(
    T0.add({ minutes: 2 }).toString(),
  );
  expect(view.handle.gate).toMatchObject({
    status: "claimed",
    blocked: { key: "game.curse.blocked.claimed" },
  });
});

test("a turned-down try has to wait, and a dwell has to be started and met", () => {
  const cooling = instance("curse_labyrinth", {
    gate: gate({
      attemptCooldown: Temporal.Duration.from({ minutes: 10 }),
    }) as never,
    cooldowns: [{
      key: "attempt",
      timer: {
        startedAt: T0,
        duration: Temporal.Duration.from({ minutes: 10 }),
      },
    }] as never,
  });
  const a = deriveCurses(run([], {}, [cooling]), { size: "M", now }).curses[0]!;
  expect(a.handle.gate!.cooldown).toBeDefined();
  expect(a.handle.gate!.blocked).toMatchObject({
    key: "game.curse.blocked.cooldown",
  });

  const dwell = Temporal.Duration.from({ minutes: 5 });
  const idle = instance("curse_mediocre_travel_agent", {
    gate: gate({ dwell }) as never,
  });
  const b = deriveCurses(run([], {}, [idle]), { size: "M", now }).curses[0]!;
  expect(b.handle.gate!.dwell).toMatchObject({ started: false, met: false });
  expect(b.handle.gate!.blocked).toMatchObject({
    key: "game.curse.blocked.dwellFirst",
  });

  const going = instance("curse_mediocre_travel_agent", {
    gate: gate({ dwell, dwellStartedAt: T0.add({ minutes: 3 }) }) as never,
  });
  const c = deriveCurses(run([], {}, [going]), { size: "M", now }).curses[0]!;
  expect(c.handle.gate!.dwell).toMatchObject({ started: true, met: false });
  expect(c.handle.gate!.blocked).toMatchObject({
    key: "game.curse.blocked.dwell",
  });

  const met = deriveCurses(run([], {}, [going]), {
    size: "M",
    now: T0.add({ minutes: 9 }),
  }).curses[0]!;
  expect(met.handle.gate!.dwell).toMatchObject({ met: true });
  expect(met.handle.gate!.blocked).toBeUndefined();
});

test("a constraint, a failure to report and a game of hangman each have a handle", () => {
  const ransom = instance("curse_ransom_note", {
    constraint: {
      constraintId: "ransom_note_photo_attached",
      check: "asserted",
      of: 1,
      remaining: 1,
      satisfied: false,
      evidence: [],
      declared: null,
      reference: null,
    } as never,
  });
  const lemon = instance("curse_lemon_phylactery", {
    gate: gate({ status: "cleared" }) as never,
    watch: {
      watchId: "w1",
      failure: "lemon_detached",
      award: Temporal.Duration.from({ minutes: 45 }),
      once: true,
      status: "active",
      triggers: 0,
    } as never,
  });
  const hangman = instance("curse_hidden_hangman", {
    gate: gate({ by: "subgame", evidenceKinds: [] }) as never,
    subgame: {
      kind: "hangman",
      losses: 1,
      limit: 2,
      finalWait: Temporal.Duration.from({ minutes: 10 }),
    } as never,
  });
  const model = deriveCurses(run([], {}, [ransom, lemon, hangman]), {
    size: "M",
    now,
  });
  const [r, l, h] = model.curses;
  expect(r!.handle.constraint).toMatchObject({
    remaining: 1,
    evidence: ["photo"],
    satisfied: false,
  });
  expect(r!.state).toBe("activeBlocking");
  expect(l!.handle.watch).toMatchObject({ open: true, triggers: 0 });
  expect(l!.handle.gate).toBeUndefined();
  expect(h!.handle.hangman).toMatchObject({ losses: 1, limit: 2 });
  expect(h!.counters[0]).toMatchObject({ done: 1, total: 2 });
});

test("an ended curse has no handle and says how it ended", () => {
  const ended = (reason: CurseInstance["endReason"], over = {}) =>
    instance("curse_luxury_car", {
      status: "ended",
      endedAt: T0,
      endReason: reason,
      ...over,
    });
  const states = (reason: CurseInstance["endReason"], over = {}) =>
    deriveCurses(run([], {}, [ended(reason, over)]), { size: "M", now })
      .curses[0]!;
  expect(states("cleared").state).toBe("cleared");
  expect(states("expired").state).toBe("expired");
  expect(states("watch_triggered").state).toBe("penaltyAwarded");
  expect(
    states("cleared", {
      gate: gate({ status: "cleared", clearedVia: "timeout" }),
    })
      .state,
  ).toBe("autoCleared");
  const view = states("cleared");
  expect(view.live).toBe(false);
  expect(view.handle).toEqual({});
  expect(
    deriveCurses(run([], {}, [ended("cleared")]), { size: "M", now }).blocking,
  )
    .toBeUndefined();
});

test("Spotty Memory owes a roll until it is rolled, and the mapping locks", () => {
  const spotty = instance("curse_spotty_memory", {
    rest: {
      kind: "category_disable",
      mapping: ["matching", "measuring", "radar", "thermometer", "tentacles"],
      disabled: null,
      rolls: 0,
      questionsAtCast: 0,
    } as never,
  });
  const view = deriveCurses(run([], {}, [spotty]), { size: "M", now })
    .curses[0]!;
  expect(view.handle.spotty).toMatchObject({
    owed: 1,
    editable: true,
    disabled: null,
  });
  const rolled = instance("curse_spotty_memory", {
    rest: {
      kind: "category_disable",
      mapping: ["matching", "measuring", "radar", "thermometer", "tentacles"],
      disabled: "radar",
      rolls: 1,
      questionsAtCast: 0,
    } as never,
  });
  expect(
    deriveCurses(run([], {}, [rolled]), { size: "M", now }).curses[0]!.handle
      .spotty,
  ).toMatchObject({ owed: 0, editable: false, disabled: "radar" });
});

test("a Jammed Door lets the seekers add doorways, each with a wait of its own", () => {
  const door = instance("curse_jammed_door", {
    timed: {
      timer: { startedAt: T0, duration: Temporal.Duration.from({ hours: 1 }) },
      ruleId: "jammed_door_dice",
      cooldown: Temporal.Duration.from({ minutes: 10 }),
      expired: false,
    } as never,
    cooldowns: [{
      key: "doorway:Café Royal",
      timer: {
        startedAt: T0,
        duration: Temporal.Duration.from({ minutes: 10 }),
      },
    }] as never,
  });
  const view = deriveCurses(run([], {}, [door]), { size: "M", now }).curses[0]!;
  expect(view.handle.doorways).toBeDefined();
  expect(view.timers.map((t) => t.id)).toEqual([
    "curse-curse_jammed_door-duration",
    "curse-curse_jammed_door-doorway:Café Royal",
  ]);
});

test("a game that is paused freezes the timers of a curse", () => {
  const timed = instance("curse_right_turn", {
    timed: {
      timer: {
        startedAt: T0,
        duration: Temporal.Duration.from({ minutes: 40 }),
      },
      ruleId: "right_turn_only",
      cooldown: null,
      expired: false,
    } as never,
  });
  const state = run([], {}, [timed]);
  const paused: PlayState = {
    ...state,
    game: {
      ...state.game,
      status: "in_progress",
      pauses: [{
        pausedAt: T0.add({ minutes: 2 }),
        resumedAt: null,
        by: "mbr_a",
        reason: "x",
      }],
    } as never,
  };
  const view = deriveCurses(paused, { size: "M", now }).curses[0]!;
  expect(view.timers[0]!.remainingAtPause).toBeDefined();
  expect(view.timers[0]!.pausedReason).toBe("game");
});
