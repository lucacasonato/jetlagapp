// Scenario tests for the run lifecycle on the FakeClock (01 §2.4, §3.3, §3.9).
import { FakeClock, minutes, seconds } from "@jetlag/time";
import * as fc from "fast-check";
import { describe, expect, test } from "vitest";
import { gameVisibility } from "../events.ts";
import { replay } from "../harness.ts";
import type { Id } from "../harness.ts";
import { Simulation } from "../simulation.ts";
import { NO_REVEALS, type Viewer } from "../visibility.ts";
import { gateGameIntent } from "../game/machine.ts";
import {
  type GameConfig,
  initialGameState,
  type MembershipId,
  type RosterMember,
  type TeamId,
} from "../game/state.ts";
import { createPlayMachine, questionGate, runHiderClock } from "./machine.ts";
import {
  activeRun,
  currentRun,
  defaultRunSettings,
  type GeoPoint,
  initialPlayState,
  outageGraceIntent,
  type PlayEvent,
  type PlayIntent,
  type RunSettings,
  type StationId,
} from "./state.ts";

const ZONE = "Europe/Zurich";
const T0 = Temporal.Instant.from("2026-12-23T08:00:00Z");

const team = (s: string) => s as TeamId;
const mid = (s: string) => s as MembershipId;
const sid = (s: string) => s as StationId;
const [A, B, C] = [team("A"), team("B"), team("C")];

const HOST = mid("host"); // team A (hider team in run 1)
const A2 = mid("a2");
const B1 = mid("b1");
const B2 = mid("b2");
const C1 = mid("c1");
const SPEC = mid("spec");

const roster: GameConfig["roster"] = {
  teams: [A, B, C],
  members: [
    { id: HOST, teamId: A, role: "player", isHost: true },
    { id: A2, teamId: A, role: "player", isHost: false },
    { id: B1, teamId: B, role: "player", isHost: false },
    { id: B2, teamId: B, role: "player", isHost: false },
    { id: C1, teamId: C, role: "player", isHost: false },
    { id: SPEC, teamId: null, role: "spectator", isHost: false },
  ] satisfies RosterMember[],
};

const STATIONS: Record<string, GeoPoint> = {
  s1: { lat: 47.0, lon: 8.0 },
  s2: { lat: 47.01, lon: 8.0 },
};
const SPOT: GeoPoint = { lat: 47.0001, lon: 8.0001 };
const START: GeoPoint = { lat: 46.9, lon: 8.1 };

const machine = createPlayMachine({
  center: (id) => STATIONS[id] ?? null,
  distanceMeters: (a, b) =>
    Math.hypot((a.lat - b.lat) * 111_000, (a.lon - b.lon) * 76_000),
});

let counter = 0;
function intent<T extends PlayIntent["type"]>(
  type: T,
  payload: Extract<PlayIntent, { type: T }>["payload"] = {} as never,
): PlayIntent {
  return { type, payload, intentId: `i-${++counter}` } as PlayIntent;
}

function setup(
  over: Partial<GameConfig> = {},
  settings: Partial<RunSettings> = {},
) {
  const clock = new FakeClock(T0);
  const config: GameConfig = {
    roster,
    timeZone: ZONE,
    schedule: [],
    hardOutAt: null,
    hardOutRunPolicy: "score_as_found",
    ...over,
  };
  const sim = new Simulation(
    machine,
    initialPlayState(
      initialGameState(config),
      defaultRunSettings("S", "metric", settings),
    ),
    clock,
    "game-1" as Id<"Game">,
  );
  return { clock, sim };
}

type Sim = ReturnType<typeof setup>["sim"];
type Actor = MembershipId | "system";

function ok(sim: Sim, i: PlayIntent, actor: Actor) {
  const r = sim.submit(i, actor);
  if (!r.ok) throw new Error(`rejected: ${r.error.code}`);
  return r.events.map((e) => e.type);
}

function code(sim: Sim, i: PlayIntent, actor: Actor) {
  const r = sim.submit(i, actor);
  if (r.ok) throw new Error("expected a rejection");
  return r.error.code;
}

function start(sim: Sim) {
  return ok(
    sim,
    intent("StartGame", {
      hidingOrder: [A, B, C],
      rngSeedCommitment: "abc",
      startLocation: START,
    }),
    HOST,
  );
}

const mins = (d: Temporal.Duration) => d.total({ unit: "minute" });
const run = (sim: Sim) => currentRun(sim.state)!;
const declare = (sim: Sim, id: string, by: Actor = HOST) =>
  ok(
    sim,
    intent("DeclareStation", { stationId: sid(id), anchorFix: null }),
    by,
  );
/** The hider clock of the current run at `now`, in minutes. */
const clockAt = (sim: Sim, now: Temporal.Instant) =>
  mins(runHiderClock(sim.state, run(sim), now));

/** Starts the game, hides with a declared station and reaches seeking. */
function toSeeking() {
  const t = setup();
  start(t.sim);
  declareAndRun(t.sim);
  t.sim.advance(minutes(30));
  expect(run(t.sim).phase).toBe("seeking");
  return t;
}

describe("starting the game", () => {
  test("planning for run 1 starts with the game", () => {
    const { sim } = setup();
    expect(start(sim)).toEqual(["GameStarted", "RunPlanningStarted"]);
    expect(run(sim)).toMatchObject({
      id: "run-1",
      index: 0,
      rotation: 0,
      hiderTeamId: A,
      phase: "planning",
      startLocation: START,
      planningStartedAt: T0,
    });
    expect(sim.events[1]!.runId).toBe("run-1");
  });

  test("the game's own rejections pass through", () => {
    const { sim } = setup();
    expect(
      code(
        sim,
        intent("StartGame", {
          hidingOrder: [A, B],
          rngSeedCommitment: "x",
          startLocation: null,
        }),
        HOST,
      ),
    ).toBe("error.hiding_order_invalid");
    expect(sim.state.runs).toHaveLength(0);
  });
});

describe("planning", () => {
  test("hiding period starts by itself after PT10M of game clock", () => {
    const { sim } = setup();
    start(sim);
    sim.advance(minutes(9));
    expect(run(sim).phase).toBe("planning");
    sim.advance(minutes(1));
    expect(run(sim)).toMatchObject({
      phase: "hiding_period",
      hidingPeriodStartedAt: T0.add(minutes(10)),
    });
    expect(sim.events.at(-1)).toMatchObject({
      type: "HidingPeriodStarted",
      actor: "timer",
      payload: { trigger: "auto" },
    });
  });

  test("the hider team can start the hiding period early", () => {
    const { sim } = setup();
    start(sim);
    sim.advance(minutes(3));
    expect(code(sim, intent("StartHidingPeriod"), B1)).toBe(
      "error.not_hider_team",
    );
    expect(code(sim, intent("StartHidingPeriod"), SPEC)).toBe(
      "error.not_a_player",
    );
    expect(ok(sim, intent("StartHidingPeriod"), A2)).toEqual([
      "HidingPeriodStarted",
    ]);
    expect(run(sim).hidingPeriod).toEqual(minutes(30));
    expect(code(sim, intent("StartHidingPeriod"), A2)).toBe(
      "error.run_not_in_planning",
    );
    // The auto deadline is gone.
    expect(sim.nextDeadline()?.kind).toBe("hiding_period_end");
  });

  test("planningAutoStart off waits for the hider", () => {
    const { sim } = setup({}, { planningAutoStart: false });
    start(sim);
    expect(sim.nextDeadline()).toBeUndefined();
    sim.advance(minutes(60));
    expect(run(sim).phase).toBe("planning");
  });

  test("a pause freezes planning", () => {
    const { sim } = setup();
    start(sim);
    sim.advance(minutes(4));
    ok(
      sim,
      { type: "Pause", payload: { reason: "safety" }, intentId: "p" },
      B1,
    );
    expect(sim.nextDeadline()).toBeUndefined();
    sim.advance(minutes(30));
    expect(run(sim).phase).toBe("planning");
    ok(sim, intent("ApproveResume"), B1);
    ok(sim, intent("ApproveResume"), HOST);
    // 6 minutes of planning are left.
    expect(sim.nextDeadline()!.at).toEqual(sim.state.game.pauses[0]!.resumedAt!
      .add(minutes(6)));
  });

  test("no station and no questions during planning", () => {
    const { sim } = setup();
    start(sim);
    expect(
      code(
        sim,
        intent("DeclareStation", { stationId: sid("s1"), anchorFix: null }),
        HOST,
      ),
    ).toBe("error.hiding_period_not_started");
    expect(questionGate(sim.state, T0)).toEqual({
      code: "error.run_not_seeking",
    });
  });
});

describe("hiding period, station declare and lock", () => {
  test("the hider may change the station until the period ends", () => {
    const { sim } = setup();
    start(sim);
    ok(sim, intent("StartHidingPeriod"), HOST);
    expect(declare(sim, "s1")).toEqual([
      "HiderStationDeclared",
      "LocationAnchorChanged",
    ]);
    expect(run(sim)).toMatchObject({ station: "s1", anchor: HOST });
    sim.advance(minutes(5));
    // A second declaration by another member keeps the anchor.
    expect(declare(sim, "s2", A2)).toEqual(["HiderStationDeclared"]);
    expect(run(sim)).toMatchObject({ station: "s2", anchor: HOST });
    expect(run(sim).zones).toHaveLength(0);
  });

  test("only hider team players, only official stations", () => {
    const { sim } = setup();
    start(sim);
    ok(sim, intent("StartHidingPeriod"), HOST);
    expect(
      code(
        sim,
        intent("DeclareStation", { stationId: sid("s1"), anchorFix: null }),
        B1,
      ),
    ).toBe("error.not_hider_team");
    expect(
      code(
        sim,
        intent("DeclareStation", { stationId: sid("nope"), anchorFix: null }),
        HOST,
      ),
    ).toBe("error.unknown_station");
  });

  test("the anchor fix far from the station is flagged", () => {
    const { sim } = setup();
    start(sim);
    ok(sim, intent("StartHidingPeriod"), HOST);
    ok(
      sim,
      intent("DeclareStation", {
        stationId: sid("s1"),
        anchorFix: { lat: 47.001, lon: 8.0 }, // about 111 m
      }),
      HOST,
    );
    expect(run(sim).stationFarFromAnchor).toBe(false);
    ok(
      sim,
      intent("DeclareStation", {
        stationId: sid("s1"),
        anchorFix: { lat: 47.002, lon: 8.0 }, // about 222 m
      }),
      HOST,
    );
    expect(run(sim).stationFarFromAnchor).toBe(true);
  });

  test("station distance warns above 150 m and audit-flags above 300 m", () => {
    const { sim } = setup();
    start(sim);
    ok(sim, intent("StartHidingPeriod"), HOST);
    const declareAt = (lat: number) => {
      ok(
        sim,
        intent("DeclareStation", {
          stationId: sid("s1"),
          anchorFix: { lat, lon: 8.0 },
        }),
        HOST,
      );
      return sim.events.findLast((e) => e.type === "HiderStationDeclared")!
        .payload as {
          farFromAnchor: boolean | null;
          auditFlagged: boolean | null;
          anchorDistanceMeters: number | null;
        };
    };
    // 111 m: no warning.
    expect(declareAt(47.001)).toEqual(
      expect.objectContaining({
        farFromAnchor: false,
        auditFlagged: false,
        anchorDistanceMeters: 111,
      }),
    );
    // 222 m: warned, not flagged.
    expect(declareAt(47.002)).toEqual(
      expect.objectContaining({ farFromAnchor: true, auditFlagged: false }),
    );
    expect(run(sim)).toMatchObject({
      stationFarFromAnchor: true,
      stationAuditFlagged: false,
    });
    // 333 m: warned and flagged for the audit.
    expect(declareAt(47.003)).toEqual(
      expect.objectContaining({ farFromAnchor: true, auditFlagged: true }),
    );
    expect(run(sim)).toMatchObject({
      stationFarFromAnchor: true,
      stationAuditFlagged: true,
    });
    // No fix: nothing to judge. The declaration is still accepted.
    declare(sim, "s1");
    expect(run(sim)).toMatchObject({
      stationFarFromAnchor: null,
      stationAuditFlagged: null,
    });
  });

  test("the station flags are hider-team only", () => {
    const { sim } = setup();
    start(sim);
    ok(sim, intent("StartHidingPeriod"), HOST);
    ok(
      sim,
      intent("DeclareStation", {
        stationId: sid("s1"),
        anchorFix: { lat: 47.003, lon: 8.0 },
      }),
      HOST,
    );
    const e = sim.events.find((x) => x.type === "HiderStationDeclared")!;
    expect(e.visibility).toBe("hider_team");
    expect(gameVisibility.project(e, { class: "seeker_side" })).toBeNull();
  });

  test("the station locks and the zone is created when the period ends", () => {
    const { sim } = setup();
    start(sim);
    declareAndRun(sim);
    sim.advance(minutes(30));
    const periodEnd = T0.add(minutes(30));
    expect(sim.events.slice(-2).map((e) => e.type)).toEqual([
      "HidingPeriodEnded",
      "ZoneChanged",
    ]);
    expect(run(sim)).toMatchObject({
      phase: "seeking",
      seekingStartedAt: periodEnd,
    });
    expect(run(sim).zones[0]).toMatchObject({
      stationId: "s1",
      center: STATIONS["s1"],
      radiusFactor: 1,
      cause: "hiding_period_end",
      validFrom: periodEnd,
      baseRadius: { metric: { unit: "m", value: 500 } },
    });
    expect(
      code(
        sim,
        intent("DeclareStation", { stationId: sid("s2"), anchorFix: null }),
        HOST,
      ),
    ).toBe("error.station_locked");
    expect(run(sim).station).toBe("s1");
  });

  test("the zone radius follows the game size", () => {
    const clock = new FakeClock(T0);
    const sim = new Simulation(
      machine,
      initialPlayState(
        initialGameState({
          roster,
          timeZone: ZONE,
          schedule: [],
          hardOutAt: null,
          hardOutRunPolicy: "score_as_found",
        }),
        defaultRunSettings("L", "imperial", { planningAutoStart: false }),
      ),
      clock,
    );
    start(sim);
    ok(sim, intent("StartHidingPeriod"), HOST);
    expect(run(sim).hidingPeriod).toEqual(minutes(180));
    declare(sim, "s1");
    sim.advance(minutes(180));
    expect(run(sim).zones[0]!.baseRadius.imperial).toEqual({
      unit: "mi",
      value: 0.5,
    });
  });

  test("a pause or a rest freezes the hiding period", () => {
    const { sim } = setup();
    start(sim);
    declareAndRun(sim);
    sim.advance(minutes(10));
    ok(
      sim,
      { type: "Pause", payload: { reason: "safety" }, intentId: "p" },
      B1,
    );
    expect(sim.nextDeadline()).toBeUndefined();
    sim.advance(minutes(60));
    expect(run(sim).phase).toBe("hiding_period");
    ok(sim, intent("ApproveResume"), B1);
    ok(sim, intent("ApproveResume"), HOST);
    expect(sim.nextDeadline()).toMatchObject({
      kind: "hiding_period_end",
      at: sim.state.game.pauses[0]!.resumedAt!.add(minutes(20)),
    });
    sim.advance(minutes(20));
    expect(run(sim).phase).toBe("seeking");
    // Pause time never counted as hiding time.
    expect(run(sim).seekingStartedAt).toEqual(
      T0.add(minutes(10 + 60 + 20)),
    );
  });

  test("the hiding period is not hiding time (V2-3)", () => {
    const { sim } = setup();
    start(sim);
    declareAndRun(sim);
    sim.advance(minutes(29));
    expect(clockAt(sim, T0.add(minutes(29)))).toBe(0);
    sim.advance(minutes(1));
    expect(clockAt(sim, T0.add(minutes(30)))).toBe(0);
    expect(clockAt(sim, T0.add(minutes(45)))).toBe(15);
  });
});

/** Declares s1 and starts the hiding period right away. */
function declareAndRun(sim: Sim) {
  ok(sim, intent("StartHidingPeriod"), HOST);
  declare(sim, "s1");
}

describe("no station at the end of the hiding period (E-1)", () => {
  function undeclared() {
    const t = setup();
    start(t.sim);
    ok(t.sim, intent("StartHidingPeriod"), HOST);
    t.sim.advance(minutes(30));
    return t;
  }

  test("seeking and the hider clock start on time without a zone", () => {
    const { sim } = undeclared();
    expect(sim.events.at(-1)!.type).toBe("HidingPeriodEnded");
    expect(run(sim)).toMatchObject({
      phase: "seeking",
      seekingStartedAt: T0.add(minutes(30)),
    });
    expect(run(sim).zones).toHaveLength(0);
    expect(clockAt(sim, T0.add(minutes(40)))).toBe(10);
  });

  test("seekers wait for the declaration, for at most PT5M", () => {
    const { sim } = undeclared();
    const at = (sec: number) => T0.add(minutes(30)).add(seconds(sec));
    expect(questionGate(sim.state, at(0))).toEqual({
      code: "error.declare_station_pending",
    });
    expect(questionGate(sim.state, at(299))).toEqual({
      code: "error.declare_station_pending",
    });
    expect(questionGate(sim.state, at(300))).toBeNull();
  });

  test("the declaration is the zone at once, and then it is locked", () => {
    const { sim } = undeclared();
    sim.advance(minutes(2));
    expect(declare(sim, "s2")).toEqual([
      "HiderStationDeclared",
      "LocationAnchorChanged",
      "ZoneChanged",
    ]);
    expect(run(sim).zones[0]).toMatchObject({
      stationId: "s2",
      validFrom: T0.add(minutes(32)),
    });
    expect(questionGate(sim.state, T0.add(minutes(32)))).toBeNull();
    expect(
      code(
        sim,
        intent("DeclareStation", { stationId: sid("s1"), anchorFix: null }),
        HOST,
      ),
    ).toBe("error.station_locked");
  });

  test("a pause during the wait does not use it up", () => {
    const { sim } = undeclared();
    sim.advance(minutes(4));
    ok(
      sim,
      { type: "Pause", payload: { reason: "safety" }, intentId: "p" },
      B1,
    );
    sim.advance(minutes(30));
    ok(sim, intent("ApproveResume"), B1);
    ok(sim, intent("ApproveResume"), HOST);
    const now = sim.state.game.pauses[0]!.resumedAt!;
    expect(questionGate(sim.state, now.add(seconds(30)))).toEqual({
      code: "error.declare_station_pending",
    });
    expect(questionGate(sim.state, now.add(minutes(1)))).toBeNull();
  });
});

describe("seeking and the question gate", () => {
  test("seeking with a zone opens questions", () => {
    const { sim } = toSeeking();
    expect(questionGate(sim.state, T0.add(minutes(31)))).toBeNull();
  });

  test("a paused game closes them", () => {
    const { sim } = toSeeking();
    ok(
      sim,
      { type: "Pause", payload: { reason: "safety" }, intentId: "p" },
      B1,
    );
    expect(questionGate(sim.state, T0.add(minutes(31)))).toEqual({
      code: "error.game_paused",
    });
    expect(gateGameIntent(sim.state.game)).toEqual({
      code: "error.game_paused",
    });
  });
});

describe("end game", () => {
  test("a computed detection starts it after the debounce", () => {
    const { sim } = toSeeking();
    sim.advance(minutes(10));
    expect(
      code(
        sim,
        intent("DetectEndGame", {
          seekerId: B1,
          offTransitFor: seconds(29),
          hidingSpot: SPOT,
        }),
        "system",
      ),
    ).toBe("error.end_game_debounce");
    expect(
      code(
        sim,
        intent("DetectEndGame", {
          seekerId: B1,
          offTransitFor: seconds(30),
          hidingSpot: SPOT,
        }),
        B1,
      ),
    ).toBe("error.system_only");
    expect(
      code(
        sim,
        intent("DetectEndGame", {
          seekerId: HOST,
          offTransitFor: seconds(30),
          hidingSpot: SPOT,
        }),
        "system",
      ),
    ).toBe("error.not_a_seeker");
    expect(
      ok(
        sim,
        intent("DetectEndGame", {
          seekerId: B1,
          offTransitFor: seconds(31),
          hidingSpot: SPOT,
        }),
        "system",
      ),
    ).toEqual(["EndGameDetected", "EndGameStarted"]);
    expect(run(sim).endGame).toEqual({
      startedAt: T0.add(minutes(40)),
      source: "computed",
      hidingSpot: SPOT,
    });
    expect(
      code(
        sim,
        intent("DetectEndGame", {
          seekerId: B2,
          offTransitFor: seconds(60),
          hidingSpot: SPOT,
        }),
        "system",
      ),
    ).toBe("error.end_game_already_started");
  });

  test("the hider can declare it early, once", () => {
    const { sim } = toSeeking();
    expect(
      code(sim, intent("DeclareEndGame", { hidingSpot: SPOT }), B1),
    ).toBe("error.not_hider_team");
    expect(
      ok(sim, intent("DeclareEndGame", { hidingSpot: SPOT }), A2),
    ).toEqual(["EndGameStarted"]);
    expect(run(sim).endGame).toMatchObject({ source: "hider_declared" });
    expect(
      code(sim, intent("DeclareEndGame", { hidingSpot: SPOT }), A2),
    ).toBe("error.end_game_already_started");
  });

  test("the hider cannot declare it during a Move window", () => {
    const { sim } = toSeeking();
    // The Move window itself is RULES-08. Open one through the typed input.
    const r = run(sim);
    sim.state = {
      ...sim.state,
      runs: [{
        ...r,
        exclusions: {
          ...r.exclusions,
          moveWindows: [{ start: T0, end: null }],
        },
      }],
    };
    expect(
      code(sim, intent("DeclareEndGame", { hidingSpot: SPOT }), HOST),
    ).toBe("error.move_window_active");
  });

  test("detection needs a zone, and not the planning or hiding phase", () => {
    const { sim } = setup();
    start(sim);
    expect(
      code(
        sim,
        intent("DetectEndGame", {
          seekerId: B1,
          offTransitFor: seconds(60),
          hidingSpot: null,
        }),
        "system",
      ),
    ).toBe("error.run_not_seeking");
    ok(sim, intent("StartHidingPeriod"), HOST);
    sim.advance(minutes(30));
    expect(
      code(
        sim,
        intent("DetectEndGame", {
          seekerId: B1,
          offTransitFor: seconds(60),
          hidingSpot: null,
        }),
        "system",
      ),
    ).toBe("error.no_zone");
  });

  test("announceEndGameToSeekers adds a payload-free public event (R1)", () => {
    const t = setup({}, { announceEndGameToSeekers: true });
    start(t.sim);
    declareAndRun(t.sim);
    t.sim.advance(minutes(30));
    expect(
      ok(t.sim, intent("DeclareEndGame", { hidingSpot: SPOT }), HOST),
    ).toEqual(["EndGameStarted", "EndGameAnnounced"]);
    const announced = t.sim.events.at(-1)!;
    expect(announced.payload).toEqual({});
  });
});

describe("found claim and dispute", () => {
  test("the clock stops at the claim, not at the confirmation", () => {
    const { sim } = toSeeking();
    sim.advance(minutes(20));
    expect(ok(sim, intent("ClaimFound"), B1)).toEqual(["HiderFoundClaimed"]);
    expect(run(sim)).toMatchObject({
      phase: "found_pending",
      stoppedAt: T0.add(minutes(50)),
    });
    sim.advance(minutes(1));
    expect(ok(sim, intent("ConfirmFound"), A2)).toEqual([
      "HiderFoundConfirmed",
    ]);
    expect(run(sim)).toMatchObject({
      phase: "settlement",
      endReason: "found",
      endedAt: T0.add(minutes(51)),
    });
    expect(clockAt(sim, T0.add(minutes(90)))).toBe(20);
  });

  test("only the other side confirms or disputes", () => {
    const { sim } = toSeeking();
    expect(code(sim, intent("ConfirmFound"), A2)).toBe("error.no_open_claim");
    ok(sim, intent("ClaimFound"), B1);
    expect(code(sim, intent("ConfirmFound"), B2)).toBe("error.own_claim");
    expect(code(sim, intent("DisputeFound"), C1)).toBe("error.own_claim");
    expect(code(sim, intent("ClaimFound"), C1)).toBe("error.claim_open");
    expect(code(sim, intent("ConfirmFound"), SPEC)).toBe("error.not_a_player");
  });

  test("the hider team can claim too, and the seekers answer", () => {
    const { sim } = toSeeking();
    ok(sim, intent("ClaimFound"), HOST);
    expect(code(sim, intent("DisputeFound"), A2)).toBe("error.own_claim");
    expect(ok(sim, intent("ConfirmFound"), C1)).toEqual([
      "HiderFoundConfirmed",
    ]);
  });

  test("a dispute removes the claim and the clock never stopped", () => {
    const { sim } = toSeeking();
    sim.advance(minutes(10));
    ok(sim, intent("ClaimFound"), B1);
    sim.advance(minutes(1));
    expect(ok(sim, intent("DisputeFound"), HOST)).toEqual([
      "HiderFoundDisputed",
    ]);
    expect(run(sim)).toMatchObject({
      phase: "seeking",
      claim: null,
      stoppedAt: null,
      disputes: 1,
    });
    // 10 + 1 + 4 minutes of seeking.
    expect(clockAt(sim, T0.add(minutes(45)))).toBe(15);
    // The seekers can claim again.
    ok(sim, intent("ClaimFound"), B2);
    expect(run(sim).phase).toBe("found_pending");
    expect(sim.nextDeadline()).toMatchObject({ kind: "claim_auto_confirm" });
  });

  test("an unanswered claim confirms itself after PT2M of game clock", () => {
    const { sim } = toSeeking();
    ok(sim, intent("ClaimFound"), B1);
    sim.advance(minutes(1));
    expect(run(sim).phase).toBe("found_pending");
    sim.advance(minutes(1));
    expect(run(sim).phase).toBe("settlement");
    expect(sim.events.at(-1)).toMatchObject({
      type: "HiderFoundConfirmed",
      actor: "timer",
      payload: { via: "auto", confirmedBy: null },
    });
  });

  test("a pause stops the auto-confirm countdown", () => {
    const { sim } = toSeeking();
    ok(sim, intent("ClaimFound"), B1);
    sim.advance(seconds(90));
    ok(
      sim,
      { type: "Pause", payload: { reason: "safety" }, intentId: "p" },
      B1,
    );
    sim.advance(minutes(10));
    expect(run(sim).phase).toBe("found_pending");
    ok(sim, intent("ApproveResume"), B1);
    ok(sim, intent("ApproveResume"), HOST);
    sim.advance(seconds(24));
    expect(run(sim).phase).toBe("found_pending");
    sim.advance(seconds(6));
    expect(run(sim).phase).toBe("settlement");
  });

  test("no claim before seeking", () => {
    const { sim } = setup();
    start(sim);
    expect(code(sim, intent("ClaimFound"), B1)).toBe("error.run_not_seeking");
  });

  test("a paused game accepts no run intents", () => {
    const { sim } = toSeeking();
    ok(
      sim,
      { type: "Pause", payload: { reason: "safety" }, intentId: "p" },
      B1,
    );
    expect(code(sim, intent("ClaimFound"), B1)).toBe("error.game_paused");
    expect(
      code(sim, intent("DeclareEndGame", { hidingSpot: null }), HOST),
    ).toBe("error.game_paused");
  });
});

describe("planning break and rotation", () => {
  /** Plays one run to the settlement. */
  function playRun(sim: Sim, hider: MembershipId, seeker: MembershipId) {
    ok(sim, intent("StartHidingPeriod"), hider);
    ok(
      sim,
      intent("DeclareStation", { stationId: sid("s1"), anchorFix: null }),
      hider,
    );
    sim.advance(minutes(30));
    ok(sim, intent("DeclareEndGame", { hidingSpot: SPOT }), hider);
    sim.advance(minutes(5));
    ok(sim, intent("ClaimFound"), seeker);
    ok(sim, intent("ConfirmFound"), hider);
  }

  test("scoring ends the run and the next team's planning starts", () => {
    const { sim } = setup();
    start(sim);
    playRun(sim, HOST, B1);
    expect(code(sim, intent("ScoreRun"), HOST)).toBe("error.system_only");
    expect(ok(sim, intent("ScoreRun"), "system")).toEqual([
      "RunScored",
      "RunRevealed",
      "HiderTeamAssigned",
      "RunPlanningStarted",
    ]);
    const [first, second] = sim.state.runs;
    expect(first).toMatchObject({ id: "run-1", phase: "scored" });
    expect(second).toMatchObject({
      id: "run-2",
      index: 1,
      rotation: 0,
      hiderTeamId: B,
      phase: "planning",
      // Seekers start from the previous hider's spot.
      startLocation: SPOT,
      planningStartedAt: sim.events.at(-1)!.at,
    });
    expect(sim.state.game.hiderTeamId).toBe(B);
    const scored = sim.events.find((e) => e.type === "RunScored")!;
    expect(mins(
      (scored.payload as { score: { hiderClock: Temporal.Duration } }).score
        .hiderClock,
    )).toBe(5);
    expect(scored.runId).toBe("run-1");
    expect(sim.events.at(-1)!.actor).toBe("system");
  });

  test("the planning break is PT10M of game clock, then run 2 hides", () => {
    const { sim } = setup();
    start(sim);
    playRun(sim, HOST, B1);
    ok(sim, intent("ScoreRun"), "system");
    const planningAt = run(sim).planningStartedAt;
    expect(code(sim, intent("StartHidingPeriod"), HOST)).toBe(
      "error.not_hider_team",
    );
    sim.advance(minutes(10));
    expect(run(sim)).toMatchObject({
      id: "run-2",
      phase: "hiding_period",
      hidingPeriodStartedAt: planningAt.add(minutes(10)),
    });
  });

  test("every team hides once, then the game completes", () => {
    const { sim } = setup();
    start(sim);
    playRun(sim, HOST, B1);
    ok(sim, intent("ScoreRun"), "system");
    playRun(sim, B1, C1);
    ok(sim, intent("ScoreRun"), "system");
    expect(sim.state.game.hiderTeamId).toBe(C);
    expect(run(sim)).toMatchObject({ id: "run-3", startLocation: SPOT });
    playRun(sim, C1, HOST);
    expect(ok(sim, intent("ScoreRun"), "system")).toEqual([
      "RunScored",
      "RunRevealed",
      "GameEnded",
    ]);
    expect(sim.state.game).toMatchObject({
      status: "completed",
      endReason: "all_runs_complete",
    });
    expect(sim.state.runs.map((r) => r.hiderTeamId)).toEqual([A, B, C]);
    expect(activeRun(sim.state)).toBeUndefined();
    expect(code(sim, intent("ClaimFound"), B1)).toBe(
      "error.game_not_in_progress",
    );
  });

  test("more rotations repeat the order", () => {
    const { sim } = setup({}, { rotations: 2 });
    start(sim);
    const hiders = [HOST, B1, C1, HOST, B1, C1];
    const seekers = [B1, C1, HOST, B1, C1, HOST];
    for (let i = 0; i < 6; i++) {
      playRun(sim, hiders[i]!, seekers[i]!);
      ok(sim, intent("ScoreRun"), "system");
    }
    expect(sim.state.runs.map((r) => [r.hiderTeamId, r.rotation])).toEqual([
      [A, 0],
      [B, 0],
      [C, 0],
      [A, 1],
      [B, 1],
      [C, 1],
    ]);
    expect(sim.state.game.status).toBe("completed");
  });

  test("scoring needs a settled run", () => {
    const { sim } = toSeeking();
    expect(code(sim, intent("ScoreRun"), "system")).toBe(
      "error.run_not_in_settlement",
    );
  });

  test("the host can abort a run and rotation goes on", () => {
    const { sim } = toSeeking();
    expect(code(sim, intent("AbortRun"), B1)).toBe("error.not_host");
    expect(ok(sim, intent("AbortRun"), HOST)).toEqual([
      "RunAborted",
      "RunRevealed",
      "HiderTeamAssigned",
      "RunPlanningStarted",
    ]);
    expect(sim.state.runs[0]).toMatchObject({
      phase: "aborted",
      endReason: "aborted",
    });
    expect(run(sim)).toMatchObject({ id: "run-2", hiderTeamId: B });
    // The hiding spot was never fixed.
    expect(run(sim).startLocation).toBeNull();
  });
});

describe("hard-out", () => {
  const hardOutAt = Temporal.Instant.from("2026-12-23T09:00:00Z")
    .toZonedDateTimeISO(ZONE);

  test("during the hiding period the run did not hide, under either policy", () => {
    const early = Temporal.Instant.from("2026-12-23T08:20:00Z")
      .toZonedDateTimeISO(ZONE);
    for (const policy of ["score_as_found", "void_run"] as const) {
      const { sim } = setup({ hardOutAt: early, hardOutRunPolicy: policy });
      start(sim);
      ok(sim, intent("StartHidingPeriod"), HOST);
      sim.advance(minutes(30));
      expect(sim.events.slice(-4).map((e) => e.type)).toEqual([
        "HardOutReached",
        "RunAborted",
        "RunRevealed",
        "GameEnded",
      ]);
      expect(run(sim)).toMatchObject({ phase: "aborted" });
      expect(sim.events.find((e) => e.type === "RunAborted")!.payload).toEqual({
        reason: "did_not_hide",
      });
      expect(sim.state.game.status).toBe("completed");
    }
  });

  test("score_as_found stops the hider clock at the hard-out", () => {
    const { sim } = setup({ hardOutAt, hardOutRunPolicy: "score_as_found" });
    start(sim);
    declareAndRun(sim);
    sim.advance(minutes(60));
    expect(sim.events.slice(-3).map((e) => e.type)).toEqual([
      "HardOutReached",
      "RunHardOutSettled",
      "GameEnded",
    ]);
    expect(run(sim)).toMatchObject({
      phase: "settlement",
      endReason: "hard_out",
      stoppedAt: hardOutAt.toInstant(),
    });
    // Seeking started 08:30, the hard-out is 09:00.
    expect(clockAt(sim, T0.add(minutes(120)))).toBe(30);
    // Scoring still works after the game ended and does not rotate.
    expect(ok(sim, intent("ScoreRun"), "system")).toEqual([
      "RunScored",
      "RunRevealed",
    ]);
    expect(sim.state.runs).toHaveLength(1);
  });

  test("void_run discards a run in progress", () => {
    const { sim } = setup({ hardOutAt, hardOutRunPolicy: "void_run" });
    start(sim);
    declareAndRun(sim);
    sim.advance(minutes(60));
    expect(run(sim)).toMatchObject({ phase: "aborted" });
    expect(sim.events.find((e) => e.type === "RunAborted")!.payload).toEqual({
      reason: "hard_out_void",
    });
  });

  test("an open claim stands under score_as_found", () => {
    const { sim } = setup({ hardOutAt, hardOutRunPolicy: "score_as_found" });
    start(sim);
    declareAndRun(sim);
    sim.advance(minutes(59));
    ok(sim, intent("ClaimFound"), B1);
    sim.advance(minutes(1));
    // The claim would auto-confirm at 09:01, the hard-out is at 09:00.
    expect(sim.events.slice(-3).map((e) => e.type)).toEqual([
      "HardOutReached",
      "HiderFoundConfirmed",
      "GameEnded",
    ]);
    expect(run(sim)).toMatchObject({
      phase: "settlement",
      endReason: "hard_out",
      stoppedAt: T0.add(minutes(59)),
    });
  });
});

describe("replay", () => {
  test("folding the stream gives the same state", () => {
    const { sim } = setup();
    start(sim);
    declareAndRun(sim);
    sim.advance(minutes(30));
    ok(sim, intent("DeclareEndGame", { hidingSpot: SPOT }), HOST);
    ok(sim, intent("ClaimFound"), B1);
    ok(sim, intent("DisputeFound"), HOST);
    ok(sim, intent("ClaimFound"), B1);
    sim.advance(minutes(2));
    ok(sim, intent("ScoreRun"), "system");
    const initial = initialPlayState(
      initialGameState({
        roster,
        timeZone: ZONE,
        schedule: [],
        hardOutAt: null,
        hardOutRunPolicy: "score_as_found",
      }),
      defaultRunSettings("S", "metric"),
    );
    expect(replay(machine, initial, sim.events)).toEqual(sim.state);
  });
});

describe("anchor", () => {
  test("any hider-team player can switch it (R4, E-17)", () => {
    const { sim } = setup();
    start(sim);
    declareAndRun(sim);
    expect(run(sim).anchor).toBe(HOST);
    expect(
      ok(sim, intent("SetLocationAnchor", { membershipId: A2 }), HOST),
    ).toEqual(["LocationAnchorChanged"]);
    expect(run(sim).anchor).toBe(A2);
    expect(
      code(sim, intent("SetLocationAnchor", { membershipId: A2 }), HOST),
    ).toBe("error.anchor_unchanged");
    expect(
      code(sim, intent("SetLocationAnchor", { membershipId: B1 }), HOST),
    ).toBe("error.not_hider_team");
    expect(
      code(sim, intent("SetLocationAnchor", { membershipId: A2 }), B1),
    ).toBe("error.not_hider_team");
  });
});

describe("visibility of run events (01 §9)", () => {
  const hider: Viewer = { class: "hider_team" };
  const seeker: Viewer = { class: "seeker_side" };
  const spectator: Viewer = { class: "spectator" };

  function allEvents(settings: Partial<RunSettings> = {}) {
    const { sim } = setup({}, settings);
    start(sim);
    declareAndRun(sim);
    sim.advance(minutes(30));
    ok(sim, intent("DeclareEndGame", { hidingSpot: SPOT }), HOST);
    ok(sim, intent("ClaimFound"), B1);
    ok(sim, intent("ConfirmFound"), HOST);
    ok(sim, intent("ScoreRun"), "system");
    return sim.events;
  }

  const types = (events: PlayEvent[], viewer: Viewer, revealed = false) =>
    events
      .map((e) =>
        gameVisibility.project(
          e,
          viewer,
          revealed
            ? { ...NO_REVEALS, revealedRuns: new Set(["run-1" as Id<"Run">]) }
            : NO_REVEALS,
        )
      )
      .filter((p) => p !== null);

  test("seekers get no station, spot or end-game event", () => {
    const events = allEvents();
    for (const viewer of [seeker, spectator]) {
      const seen = types(events, viewer);
      const names = seen.map((p) => p!.type);
      expect(names).not.toContain("HiderStationDeclared");
      expect(names).not.toContain("LocationAnchorChanged");
      expect(names).not.toContain("EndGameStarted");
      expect(names).not.toContain("EndGameDetected");
      expect(names).not.toContain("EndGameAnnounced");
      // The next run's planning is public: it starts from the spot.
      const json = JSON.stringify(
        seen.filter((p) => p!.type !== "RunPlanningStarted"),
      );
      expect(json).not.toContain("47.0001");
      expect(json).not.toContain('"s1"');
    }
  });

  test("seekers see the zone only as a radius factor", () => {
    const events = allEvents();
    const zone = events.find((e) => e.type === "ZoneChanged")!;
    expect(gameVisibility.project(zone, seeker)).toMatchObject({
      view: "redacted",
      payload: {
        radiusFactor: 1,
        cause: "hiding_period_end",
        validFrom: zone.at,
      },
    });
    const payload = gameVisibility.project(zone, seeker)!.payload as object;
    expect(Object.keys(payload).sort()).toEqual([
      "cause",
      "radiusFactor",
      "validFrom",
    ]);
    expect(gameVisibility.project(zone, hider)).toMatchObject({
      view: "full",
    });
  });

  test("the hider team sees everything", () => {
    const names = types(allEvents(), hider).map((p) => p!.type);
    expect(names).toContain("HiderStationDeclared");
    expect(names).toContain("EndGameStarted");
  });

  test("the end-game announcement reaches seekers when the setting is on", () => {
    const events = allEvents({ announceEndGameToSeekers: true });
    const names = types(events, seeker).map((p) => p!.type);
    expect(names).toContain("EndGameAnnounced");
    expect(names).not.toContain("EndGameStarted");
  });

  test("everything opens after the run is revealed", () => {
    const events = allEvents();
    const seen = types(events, seeker, true);
    const spot = seen.find((p) => p!.type === "EndGameStarted")!;
    expect(spot).toMatchObject({
      view: "revealed",
      revealedBy: "end_of_run",
      payload: { hidingSpot: SPOT },
    });
    expect(seen.map((p) => p!.type)).toContain("HiderStationDeclared");
  });

  test("every run event carries its run id", () => {
    for (const e of allEvents()) {
      if (e.type === "GameStarted" || e.type.startsWith("Game")) continue;
      if (e.type === "HiderTeamAssigned") continue;
      expect(e.runId, e.type).toBeDefined();
    }
  });
});

describe("hiding-spot correction (PLAN R14)", () => {
  // The zone is 500 m around s1 (47.0, 8.0): 0.0045 degrees is 499.5 m.
  const NEAR_EDGE: GeoPoint = { lat: 47.0044, lon: 8.0 };
  const correct = (spot: GeoPoint, publiclyAccessible = true) =>
    intent("CorrectHidingSpot", { spot, publiclyAccessible });

  function endGameAt(spot: GeoPoint) {
    const t = toSeeking();
    t.sim.advance(minutes(5));
    ok(t.sim, intent("DeclareEndGame", { hidingSpot: spot }), HOST);
    return t;
  }

  test("moves the pin by up to 30 m once, inside the zone", () => {
    const { sim } = endGameAt(SPOT);
    sim.advance(minutes(1));
    // About 22 m north of the original pin.
    const to = { lat: SPOT.lat + 0.0002, lon: SPOT.lon };
    expect(ok(sim, correct(to), A2)).toEqual(["HidingSpotCorrected"]);
    expect(sim.events.at(-1)!.payload).toEqual({
      from: SPOT,
      to,
      distanceMeters: 22,
    });
    expect(run(sim).endGame!.hidingSpot).toEqual(to);
    expect(run(sim).hidingSpotCorrection).toEqual({
      at: T0.add(minutes(36)),
      from: SPOT,
      to,
    });
    // Only once, even for a smaller move.
    expect(code(sim, correct(SPOT), HOST)).toBe(
      "error.hiding_spot_already_corrected",
    );
  });

  test("exactly 30 m is allowed, more is not", () => {
    const { sim } = endGameAt({ lat: 47.0, lon: 8.0 });
    // 0.0003 degrees of latitude is 33.3 m with the test's distance.
    expect(code(sim, correct({ lat: 47.0003, lon: 8.0 }), HOST)).toBe(
      "error.hiding_spot_too_far",
    );
    // 0.00027 degrees is 29.97 m.
    expect(
      ok(sim, correct({ lat: 47.00027, lon: 8.0 }), HOST),
    ).toEqual(["HidingSpotCorrected"]);
  });

  test("a rejected attempt does not use up the correction", () => {
    const { sim } = endGameAt(SPOT);
    expect(code(sim, correct({ lat: 47.01, lon: 8.0 }), HOST)).toBe(
      "error.hiding_spot_too_far",
    );
    expect(run(sim).hidingSpotCorrection).toBeNull();
    expect(
      ok(sim, correct({ lat: SPOT.lat + 0.0001, lon: SPOT.lon }), HOST),
    ).toEqual(["HidingSpotCorrected"]);
  });

  test("the new pin must be inside the zone", () => {
    const { sim } = endGameAt(NEAR_EDGE);
    // 22 m further out: 510 m from the station.
    expect(
      code(sim, correct({ lat: 47.0046, lon: 8.0 }), HOST),
    ).toBe("error.hiding_spot_outside_zone");
    // 22 m inward is fine.
    expect(
      ok(sim, correct({ lat: 47.0042, lon: 8.0 }), HOST),
    ).toEqual(["HidingSpotCorrected"]);
  });

  test("the zone's radius factor applies", () => {
    const { sim } = endGameAt(NEAR_EDGE);
    // Halve the zone, as Tiny Home would.
    const zone = run(sim).zones.at(-1)!;
    sim.state = {
      ...sim.state,
      runs: sim.state.runs.map((r) => ({
        ...r,
        zones: [...r.zones.slice(0, -1), { ...zone, radiusFactor: 0.5 }],
      })),
    };
    expect(code(sim, correct({ lat: 47.0043, lon: 8.0 }), HOST)).toBe(
      "error.hiding_spot_outside_zone",
    );
  });

  test("the spot must be asserted publicly accessible", () => {
    const { sim } = endGameAt(SPOT);
    expect(code(sim, correct(SPOT, false), HOST)).toBe(
      "error.hiding_spot_not_accessible",
    );
  });

  test("only the hider team, only after the end game started", () => {
    const { sim } = toSeeking();
    expect(code(sim, correct(SPOT), HOST)).toBe("error.end_game_not_started");
    ok(sim, intent("DeclareEndGame", { hidingSpot: SPOT }), HOST);
    expect(code(sim, correct(SPOT), B1)).toBe("error.not_hider_team");
    expect(code(sim, correct(SPOT), SPEC)).toBe("error.not_a_player");
  });

  test("not before seeking, not once a claim is open", () => {
    const planning = setup();
    start(planning.sim);
    expect(code(planning.sim, correct(SPOT), HOST)).toBe(
      "error.run_not_seeking",
    );
    const { sim } = endGameAt(SPOT);
    ok(sim, intent("ClaimFound"), B1);
    expect(code(sim, correct(SPOT), HOST)).toBe("error.run_not_seeking");
  });

  test("an end game without a pin cannot be corrected", () => {
    const { sim } = endGameAt(null as never);
    expect(code(sim, correct(SPOT), HOST)).toBe("error.no_hiding_spot");
  });

  test("the corrected spot becomes the next run's start location", () => {
    const { sim } = endGameAt(SPOT);
    const to = { lat: SPOT.lat + 0.0001, lon: SPOT.lon };
    ok(sim, correct(to), HOST);
    ok(sim, intent("ClaimFound"), B1);
    ok(sim, intent("ConfirmFound"), HOST);
    ok(sim, intent("ScoreRun"), "system");
    expect(sim.state.runs[1]!.startLocation).toEqual(to);
  });

  test("the correction is hider-team only until the run is revealed", () => {
    const { sim } = endGameAt(SPOT);
    ok(sim, correct({ lat: SPOT.lat + 0.0001, lon: SPOT.lon }), HOST);
    const e = sim.events.at(-1)!;
    expect(e).toMatchObject({ type: "HidingSpotCorrected", runId: "run-1" });
    expect(gameVisibility.project(e, { class: "seeker_side" })).toBeNull();
    expect(gameVisibility.project(e, { class: "spectator" })).toBeNull();
    expect(gameVisibility.project(e, { class: "hider_team" })).toMatchObject({
      view: "full",
    });
    expect(
      gameVisibility.project(e, { class: "seeker_side" }, {
        ...NO_REVEALS,
        revealedRuns: new Set(["run-1" as Id<"Run">]),
      }),
    ).toMatchObject({ view: "revealed", revealedBy: "end_of_run" });
  });
});

describe("outage grace (PLAN R15)", () => {
  const grace = (from: Temporal.Instant, to: Temporal.Instant) =>
    outageGraceIntent({ from, to });

  /** Claim at 08:50, so it would confirm at 08:52. */
  function claimed() {
    const t = toSeeking();
    t.sim.advance(minutes(20));
    ok(t.sim, intent("ClaimFound"), B1);
    return t;
  }

  test("the intent is a system intent with a stable id", () => {
    const i = grace(T0, T0.add(minutes(1)));
    expect(i).toMatchObject({
      type: "OutageGrace",
      payload: { from: T0, to: T0.add(minutes(1)) },
      intentId: `outage-grace:${T0.add(minutes(1)).toString()}`,
    });
    const { sim } = claimed();
    expect(code(sim, i, B1)).toBe("error.system_only");
    expect(code(sim, i, HOST)).toBe("error.system_only");
  });

  test("a claim whose deadline fell in the downtime gets the window added", () => {
    const { clock, sim } = claimed();
    const from = T0.add(minutes(50)).add(seconds(30));
    const to = T0.add(minutes(53));
    // The server was down: nothing ticked, the clock jumps.
    clock.set(to);
    expect(sim.nextDeadline()!.at).toEqual(T0.add(minutes(52)));
    expect(ok(sim, grace(from, to), "system")).toEqual([
      "ClaimDeadlineExtended",
    ]);
    expect(sim.events.at(-1)).toMatchObject({
      actor: "system",
      runId: "run-1",
      payload: { from, to, extendBy: seconds(150) },
    });
    expect(run(sim).claim!.graceExtension.total({ unit: "second" })).toBe(150);
    expect(sim.nextDeadline()).toMatchObject({
      kind: "claim_auto_confirm",
      at: T0.add(minutes(52)).add(seconds(150)),
    });
    // The other side still has until 08:54:30.
    sim.advanceTo(T0.add(minutes(54)).add(seconds(29)));
    expect(run(sim).phase).toBe("found_pending");
    expect(ok(sim, intent("ConfirmFound"), A2), "confirm in time").toEqual([
      "HiderFoundConfirmed",
    ]);
  });

  test("the claim confirms itself at the extended deadline", () => {
    const { clock, sim } = claimed();
    const to = T0.add(minutes(53)).add(seconds(30));
    clock.set(to);
    // 150 s of downtime: the claim now confirms at 08:54:30.
    ok(sim, grace(T0.add(minutes(51)), to), "system");
    sim.advanceTo(T0.add(minutes(54)));
    expect(run(sim).phase).toBe("found_pending");
    sim.advanceTo(T0.add(minutes(55)));
    expect(run(sim)).toMatchObject({ phase: "settlement", endReason: "found" });
    // The hider clock stopped at the claim and is not touched.
    expect(clockAt(sim, T0.add(minutes(90)))).toBe(20);
  });

  test("a deadline outside the window is left alone", () => {
    const { clock, sim } = claimed();
    clock.set(T0.add(minutes(51)));
    // Downtime before the claim was made, and one that ends before the deadline.
    expect(ok(sim, grace(T0.add(minutes(40)), T0.add(minutes(45))), "system"))
      .toEqual([]);
    expect(sim.nextDeadline()!.at).toEqual(T0.add(minutes(52)));
    // Downtime that starts after the deadline.
    expect(ok(sim, grace(T0.add(minutes(53)), T0.add(minutes(60))), "system"))
      .toEqual([]);
    expect(run(sim).claim!.graceExtension).toEqual(seconds(0));
  });

  test("a repeated outage extends again", () => {
    const { clock, sim } = claimed();
    clock.set(T0.add(minutes(53)));
    ok(sim, grace(T0.add(minutes(51)), T0.add(minutes(53))), "system");
    // New deadline 08:54. A second outage covers it.
    clock.set(T0.add(minutes(56)));
    ok(
      sim,
      grace(T0.add(minutes(53)).add(seconds(30)), T0.add(minutes(56))),
      "system",
    );
    expect(run(sim).claim!.graceExtension.total({ unit: "second" })).toBe(270);
    expect(sim.nextDeadline()!.at).toEqual(
      T0.add(minutes(52)).add(seconds(270)),
    );
  });

  test("the hiding period and the planning break do not move", () => {
    const { clock, sim } = setup();
    start(sim);
    const planningEnd = sim.nextDeadline()!;
    expect(planningEnd).toMatchObject({ kind: "planning_end" });
    clock.set(T0.add(minutes(11)).add(seconds(0)));
    const window = [T0.add(minutes(5)), T0.add(minutes(11))] as const;
    expect(ok(sim, grace(...window), "system")).toEqual([]);
    expect(sim.nextDeadline()).toEqual(planningEnd);

    // Same for the hiding period, which started at 08:10 on the tick.
    const t = setup();
    start(t.sim);
    ok(t.sim, intent("StartHidingPeriod"), HOST);
    const hidingEnd = t.sim.nextDeadline()!;
    expect(hidingEnd).toMatchObject({ kind: "hiding_period_end" });
    t.clock.set(T0.add(minutes(20)));
    expect(
      ok(t.sim, grace(T0.add(minutes(10)), T0.add(minutes(20))), "system"),
    ).toEqual([]);
    expect(t.sim.nextDeadline()).toEqual(hidingEnd);
  });

  test("nothing happens while seeking without a claim, or between runs", () => {
    const { clock, sim } = toSeeking();
    clock.set(T0.add(minutes(60)));
    expect(ok(sim, grace(T0.add(minutes(40)), T0.add(minutes(60))), "system"))
      .toEqual([]);
    const fresh = setup();
    expect(
      ok(fresh.sim, grace(T0, T0.add(minutes(1))), "system"),
    ).toEqual([]);
  });

  test("the hard-out is a scheduled time and never moves", () => {
    const hardOutAt = Temporal.Instant.from("2026-12-23T09:00:00Z")
      .toZonedDateTimeISO(ZONE);
    const { clock, sim } = setup({ hardOutAt });
    start(sim);
    declareAndRun(sim);
    sim.advance(minutes(59));
    ok(sim, intent("ClaimFound"), B1);
    const before = sim.nextDeadline()!;
    clock.set(T0.add(minutes(60)));
    // The claim deadline (09:01) is in the window, so it moves; the game's
    // own deadlines (hard-out) do not.
    ok(
      sim,
      grace(T0.add(minutes(59)).add(seconds(30)), T0.add(minutes(61))),
      "system",
    );
    expect(before.kind).not.toBe("claim_auto_confirm");
    expect(sim.state.game.config.hardOutAt!.toInstant()).toEqual(
      hardOutAt.toInstant(),
    );
    sim.advanceTo(T0.add(minutes(61)));
    expect(run(sim)).toMatchObject({ endReason: "hard_out" });
  });
});

describe("properties", () => {
  test("pauses move the end of the hiding period but are never hiding time", () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            after: fc.integer({ min: 0, max: 8 }),
            paused: fc.integer({ min: 1, max: 40 }),
          }),
          { maxLength: 3 },
        ),
        (pauses) => {
          const { sim } = setup();
          start(sim);
          declareAndRun(sim);
          const hidingStart = T0;
          let total = 0;
          for (const p of pauses) {
            sim.advance(minutes(p.after));
            if (run(sim).phase !== "hiding_period") break;
            ok(
              sim,
              { type: "Pause", payload: { reason: "safety" }, intentId: "p" },
              B1,
            );
            sim.advance(minutes(p.paused));
            total += p.paused;
            ok(sim, intent("ApproveResume"), B1);
            ok(sim, intent("ApproveResume"), HOST);
          }
          sim.advance(minutes(30));
          const r = run(sim);
          expect(r.phase).toBe("seeking");
          expect(r.seekingStartedAt).toEqual(
            hidingStart.add(minutes(30 + total)),
          );
          expect(mins(runHiderClock(sim.state, r, r.seekingStartedAt!))).toBe(
            0,
          );
        },
      ),
    );
  });
});
