// Scenario tests for the game lifecycle on the FakeClock (01 §2.3, §2.8, §3.7, §3.8).
import { FakeClock, hours, minutes } from "@jetlag/time";
import { describe, expect, test } from "vitest";
import type { Id } from "../harness.ts";
import { replay } from "../harness.ts";
import { Simulation } from "../simulation.ts";
import { elapsed, hiderClock } from "./clocks.ts";
import { gameVisibility } from "../events.ts";
import { gameMachine, gateGameIntent } from "./machine.ts";
import { scheduleProblem, shortRests } from "./schedule.ts";
import {
  clockStateOf,
  currentDay,
  exclusionsOf,
  type GameConfig,
  type GameIntent,
  type GameLifecycleEvent,
  gameLifecycleVisibility,
  type GameState,
  initialGameState,
  type MembershipId,
  type RosterMember,
  type ScheduledGameDay,
  type TeamId,
} from "./state.ts";

const ZONE = "Europe/Zurich";
const T0 = Temporal.Instant.from("2026-12-23T08:00:00Z");

const team = (s: string) => s as TeamId;
const mid = (s: string) => s as MembershipId;
const [A, B, C] = [team("A"), team("B"), team("C")];

const HOST = mid("host");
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

const zoned = (iso: string) =>
  Temporal.Instant.from(iso).toZonedDateTimeISO(ZONE);

function day(
  index: number,
  start: string,
  end: string,
): ScheduledGameDay {
  return { index, startsAt: zoned(start), endsAt: zoned(end) };
}

let counter = 0;
function intent<T extends GameIntent["type"]>(
  type: T,
  payload: Extract<GameIntent, { type: T }>["payload"] = {} as never,
): GameIntent {
  return { type, payload, intentId: `i-${++counter}` } as GameIntent;
}

function setup(over: Partial<GameConfig> = {}) {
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
    gameMachine,
    initialGameState(config),
    clock,
    "game-1" as Id<"Game">,
  );
  return { clock, sim };
}

type Sim = ReturnType<typeof setup>["sim"];

function start(sim: Sim) {
  const r = sim.submit(
    intent("StartGame", {
      hidingOrder: [A, B, C],
      rngSeedCommitment: "abc",
    }),
    HOST,
  );
  expect(r.ok).toBe(true);
}

function ok(sim: Sim, i: GameIntent, actor: MembershipId | "system") {
  const r = sim.submit(i, actor);
  if (!r.ok) throw new Error(`rejected: ${r.error.code}`);
  return r.events.map((e) => e.type);
}

function code(sim: Sim, i: GameIntent, actor: MembershipId | "system") {
  const r = sim.submit(i, actor);
  if (r.ok) throw new Error("expected a rejection");
  return r.error.code;
}

const mins = (d: Temporal.Duration) => d.total({ unit: "minute" });
const pause = (sim: Sim, by: MembershipId) =>
  ok(sim, intent("Pause", { reason: "safety" }), by);
const approve = (sim: Sim, by: MembershipId) =>
  ok(sim, intent("ApproveResume"), by);

describe("starting the game", () => {
  test("host starts; clocks run; hider team is the first in the order", () => {
    const { sim } = setup();
    expect(sim.state.status).toBe("lobby");
    expect(clockStateOf(sim.state)).toBeNull();
    start(sim);
    expect(sim.state.status).toBe("in_progress");
    expect(clockStateOf(sim.state)).toBe("active");
    expect(sim.state.hiderTeamId).toBe(A);
    expect(sim.state.startedAt).toEqual(T0);
    expect(currentDay(sim.state)).toMatchObject({
      index: 1,
      startedBy: "host",
    });
  });

  test("only the host", () => {
    const { sim } = setup();
    expect(
      code(
        sim,
        intent("StartGame", { hidingOrder: [A, B, C], rngSeedCommitment: "x" }),
        B1,
      ),
    ).toBe("error.not_host");
  });

  test("needs two teams with a player each", () => {
    const { sim } = setup({
      roster: {
        teams: [A, B],
        members: roster.members.filter((m) => m.teamId !== B),
      },
    });
    expect(
      code(
        sim,
        intent("StartGame", { hidingOrder: [A, B], rngSeedCommitment: "x" }),
        HOST,
      ),
    ).toBe("error.not_enough_teams");
  });

  test("hiding order must list every team once", () => {
    const { sim } = setup();
    expect(
      code(
        sim,
        intent("StartGame", { hidingOrder: [A, B], rngSeedCommitment: "x" }),
        HOST,
      ),
    ).toBe("error.hiding_order_invalid");
  });

  test("hard-out must be ahead", () => {
    const { sim } = setup({
      hardOutAt: zoned("2026-12-23T07:00:00Z"),
    });
    expect(
      code(
        sim,
        intent("StartGame", { hidingOrder: [A, B, C], rngSeedCommitment: "x" }),
        HOST,
      ),
    ).toBe("error.hard_out_not_in_future");
  });

  test("a bad schedule is refused", () => {
    const { sim } = setup({
      schedule: [
        day(1, "2026-12-23T08:00:00Z", "2026-12-23T07:00:00Z"),
      ],
    });
    expect(
      code(
        sim,
        intent("StartGame", { hidingOrder: [A, B, C], rngSeedCommitment: "x" }),
        HOST,
      ),
    ).toBe("error.schedule_day_empty");
  });

  test("cannot start twice; other intents need a started game", () => {
    const { sim } = setup();
    expect(code(sim, intent("Pause", { reason: "safety" }), HOST)).toBe(
      "error.game_not_in_progress",
    );
    start(sim);
    expect(
      code(
        sim,
        intent("StartGame", { hidingOrder: [A, B, C], rngSeedCommitment: "x" }),
        HOST,
      ),
    ).toBe("error.game_already_started");
  });
});

describe("pause", () => {
  test("any player can pause; spectators and strangers cannot", () => {
    const { sim } = setup();
    start(sim);
    expect(code(sim, intent("Pause", { reason: "safety" }), SPEC)).toBe(
      "error.not_a_player",
    );
    expect(code(sim, intent("Pause", { reason: "safety" }), mid("nobody")))
      .toBe("error.not_a_player");
    expect(pause(sim, B1)).toEqual([
      "GamePaused",
      ...Array(5).fill("ResumePositionPinned"),
    ]);
    expect(clockStateOf(sim.state)).toBe("paused");
    expect(sim.state.pauses[0]).toMatchObject({
      reason: "safety",
      pausedBy: B1,
      pausedAt: T0,
      resumedAt: null,
    });
  });

  test("captures a resume position for every player, with pinned fixes", () => {
    const { sim } = setup();
    start(sim);
    ok(
      sim,
      intent("Pause", {
        reason: "comfort",
        note: "toilet",
        resumeFixes: [{ membershipId: A2, fixId: "fix-1" as Id<"Fix"> }],
      }),
      A2,
    );
    const positions = sim.state.pauses[0]!.resumePositions;
    expect(positions.map((p) => p.membershipId)).toEqual([
      HOST,
      A2,
      B1,
      B2,
      C1,
    ]);
    expect(positions.find((p) => p.membershipId === A2)?.fixId).toBe("fix-1");
    expect(positions.find((p) => p.membershipId === B1)?.fixId).toBeNull();
    expect(sim.state.pauses[0]!.note).toBe("toilet");
  });

  test("a second pause is rejected", () => {
    const { sim } = setup();
    start(sim);
    pause(sim, B1);
    expect(code(sim, intent("Pause", { reason: "other" }), C1)).toBe(
      "error.game_already_paused",
    );
  });

  test("game intents from other tasks are gated while paused", () => {
    const { sim } = setup();
    start(sim);
    expect(gateGameIntent(sim.state)).toBeNull();
    pause(sim, B1);
    expect(gateGameIntent(sim.state)).toEqual({ code: "error.game_paused" });
  });

  test("pause time is excluded from the game clock", () => {
    const { clock, sim } = setup();
    start(sim);
    clock.advance(minutes(10));
    pause(sim, B1);
    clock.advance(minutes(25));
    approve(sim, B1);
    approve(sim, HOST);
    expect(clockStateOf(sim.state)).toBe("active");
    clock.advance(minutes(5));
    const e = exclusionsOf(sim.state);
    expect(mins(elapsed("hiding_period", T0, clock.now(), e))).toBe(15);
  });
});

describe("resume needs the pauser plus one member per side", () => {
  // Hider team is A (host, a2). Seeker side is B and C.
  function paused(by: MembershipId) {
    const s = setup();
    start(s.sim);
    pause(s.sim, by);
    return s;
  }

  test("seeker pauser plus one hider-team member resumes", () => {
    const { sim } = paused(B1);
    expect(approve(sim, B1)).toEqual(["GameResumeApproved"]);
    expect(clockStateOf(sim.state)).toBe("paused");
    expect(approve(sim, A2)).toEqual(["GameResumeApproved", "GameResumed"]);
    expect(clockStateOf(sim.state)).toBe("active");
    expect(sim.state.pauses[0]).toMatchObject({ closedBy: "approvals" });
    expect(sim.state.pauses[0]!.approvals.map((a) => a.side)).toEqual([
      "seeker_side",
      "hider_team",
    ]);
  });

  test("hider-team pauser plus one seeker resumes", () => {
    const { sim } = paused(A2);
    approve(sim, C1);
    expect(clockStateOf(sim.state)).toBe("paused");
    approve(sim, A2);
    expect(clockStateOf(sim.state)).toBe("active");
  });

  test("approval order does not matter", () => {
    const { sim } = paused(B1);
    approve(sim, A2);
    approve(sim, C1);
    expect(clockStateOf(sim.state)).toBe("paused");
    approve(sim, B1);
    expect(clockStateOf(sim.state)).toBe("active");
  });

  test("the pauser alone is not enough", () => {
    const { sim } = paused(B1);
    approve(sim, B1);
    approve(sim, B2);
    expect(clockStateOf(sim.state)).toBe("paused");
  });

  test("both sides without the pauser is not enough", () => {
    const { sim } = paused(B1);
    approve(sim, A2);
    approve(sim, C1);
    expect(clockStateOf(sim.state)).toBe("paused");
  });

  test("the pauser covers their own side only", () => {
    const { sim } = paused(HOST);
    approve(sim, HOST);
    expect(clockStateOf(sim.state)).toBe("paused");
    approve(sim, B2);
    expect(clockStateOf(sim.state)).toBe("active");
  });

  test("spectators and repeat approvals are rejected", () => {
    const { sim } = paused(B1);
    expect(code(sim, intent("ApproveResume"), SPEC)).toBe("error.not_a_player");
    approve(sim, B1);
    expect(code(sim, intent("ApproveResume"), B1)).toBe(
      "error.already_approved",
    );
  });

  test("approving while active is rejected", () => {
    const { sim } = setup();
    start(sim);
    expect(code(sim, intent("ApproveResume"), B1)).toBe(
      "error.game_not_paused",
    );
  });

  test("an approval marks that player back at their position", () => {
    const { clock, sim } = paused(B1);
    clock.advance(minutes(3));
    approve(sim, B1);
    const pos = sim.state.pauses[0]!.resumePositions;
    expect(pos.find((p) => p.membershipId === B1)?.confirmedBackAt)
      .toEqual(clock.now());
    expect(pos.find((p) => p.membershipId === B2)?.confirmedBackAt)
      .toBeNull();
  });

  test("a player can say they are back without approving", () => {
    const { sim } = paused(B1);
    expect(ok(sim, intent("ConfirmBackAtPosition"), C1)).toEqual([
      "PlayerBackAtPosition",
    ]);
    expect(code(sim, intent("ConfirmBackAtPosition"), C1)).toBe(
      "error.already_confirmed",
    );
    expect(sim.state.pauses[0]!.approvals).toHaveLength(0);
  });

  test("if the pauser left, one member per side is enough", () => {
    const { sim } = paused(B1);
    approve(sim, A2);
    approve(sim, C1);
    expect(clockStateOf(sim.state)).toBe("paused");
    // Leaving waives the pauser's approval and completes the quorum.
    expect(ok(sim, intent("LeaveGame"), B1)).toEqual([
      "MemberLeft",
      "GameResumed",
    ]);
    expect(clockStateOf(sim.state)).toBe("active");
  });

  test("a pauser who left earlier is waived from the start", () => {
    const { sim } = setup();
    start(sim);
    pause(sim, B1);
    ok(sim, intent("LeaveGame"), B1);
    approve(sim, A2);
    expect(approve(sim, C1)).toEqual(["GameResumeApproved", "GameResumed"]);
  });
});

describe("host force-resume", () => {
  test("needs the host and the explicit confirmation", () => {
    const { sim } = setup();
    start(sim);
    pause(sim, B1);
    expect(code(sim, intent("ForceResume", { confirmed: true }), B2)).toBe(
      "error.not_host",
    );
    expect(code(sim, intent("ForceResume", { confirmed: false }), HOST)).toBe(
      "error.confirmation_required",
    );
    expect(clockStateOf(sim.state)).toBe("paused");
  });

  test("resumes at once with no request, and names who had not approved", () => {
    const { clock, sim } = setup();
    start(sim);
    clock.advance(minutes(1));
    pause(sim, B1);
    approve(sim, B1);
    clock.advance(minutes(2));
    const types = ok(sim, intent("ForceResume", { confirmed: true }), HOST);
    expect(types).toEqual(["GameResumeForced", "GameResumed"]);
    expect(clockStateOf(sim.state)).toBe("active");
    const forced = sim.events.find((e) => e.type === "GameResumeForced")!;
    expect(forced.payload).toMatchObject({
      hostId: HOST,
      notApproved: [HOST, A2, B2, C1],
    });
    expect(sim.state.pauses[0]).toMatchObject({
      closedBy: "forced",
      forcedResumeBy: HOST,
    });
  });

  test("only while paused", () => {
    const { sim } = setup();
    start(sim);
    expect(code(sim, intent("ForceResume", { confirmed: true }), HOST)).toBe(
      "error.game_not_paused",
    );
  });
});

describe("rest periods and game days", () => {
  const schedule = [
    day(1, "2026-12-23T08:00:00Z", "2026-12-23T17:00:00Z"),
    day(2, "2026-12-24T07:00:00Z", "2026-12-24T17:00:00Z"),
  ];

  test("the scheduled end fires on the wall clock and starts a rest", () => {
    const { clock, sim } = setup({ schedule });
    start(sim);
    expect(sim.nextDeadline()).toMatchObject({ kind: "game_day_end" });
    sim.advanceTo(Temporal.Instant.from("2026-12-23T16:59:00Z"));
    expect(clockStateOf(sim.state)).toBe("active");
    sim.advanceTo(Temporal.Instant.from("2026-12-23T17:00:00Z"));
    expect(clockStateOf(sim.state)).toBe("resting");
    expect(sim.events.findLast((e) => e.type === "GameDayEnded")).toMatchObject(
      {
        type: "GameDayEnded",
        actor: "timer",
        payload: { dayIndex: 1, trigger: "scheduled" },
      },
    );
    expect(clock.now()).toEqual(Temporal.Instant.from("2026-12-23T17:00:00Z"));
    expect(sim.state.dayStart).toMatchObject({ dayIndex: 2, opened: false });
    expect(currentDay(sim.state)!.endedAt).toEqual(clock.now());
    expect(currentDay(sim.state)!.resumePositions).toHaveLength(5);
  });

  test("the host can end the day by hand; positions use pinned fixes", () => {
    const { clock, sim } = setup({ schedule });
    start(sim);
    clock.advance(hours(2));
    expect(code(sim, intent("EndGameDay", {}), B1)).toBe("error.not_host");
    ok(
      sim,
      intent("EndGameDay", {
        resumeFixes: [{ membershipId: C1, fixId: "fix-9" as Id<"Fix"> }],
      }),
      HOST,
    );
    expect(clockStateOf(sim.state)).toBe("resting");
    expect(sim.events.findLast((e) => e.type === "GameDayEnded")).toMatchObject(
      {
        payload: { trigger: "host" },
      },
    );
    expect(
      currentDay(sim.state)!.resumePositions.find((p) => p.membershipId === C1)
        ?.fixId,
    ).toBe("fix-9");
    // No second end while resting.
    expect(code(sim, intent("EndGameDay", {}), HOST)).toBe(
      "error.game_resting",
    );
  });

  test("a pause turns into a rest when the scheduled end passes", () => {
    const { sim } = setup({ schedule });
    start(sim);
    sim.advanceTo(Temporal.Instant.from("2026-12-23T12:00:00Z"));
    pause(sim, B1);
    sim.advanceTo(Temporal.Instant.from("2026-12-23T17:00:00Z"));
    expect(clockStateOf(sim.state)).toBe("resting");
    expect(sim.state.pauses[0]).toMatchObject({ closedBy: "rest" });
    // Pause and rest do not double count: game time is 08:00-12:00 only.
    sim.advanceTo(Temporal.Instant.from("2026-12-24T06:00:00Z"));
    const e = exclusionsOf(sim.state);
    expect(
      mins(
        elapsed(
          "hiding_period",
          T0,
          Temporal.Instant.from("2026-12-24T06:00:00Z"),
          e,
        ),
      ),
    ).toBe(4 * 60);
  });

  test("pause and approvals are refused while resting", () => {
    const { sim } = setup({ schedule });
    start(sim);
    ok(sim, intent("EndGameDay", {}), HOST);
    expect(code(sim, intent("Pause", { reason: "safety" }), B1)).toBe(
      "error.game_resting",
    );
    expect(code(sim, intent("ApproveResume"), B1)).toBe(
      "error.game_not_paused",
    );
    expect(gateGameIntent(sim.state)).toEqual({ code: "error.game_paused" });
  });

  test("scheduled start only opens the check and notifies; the game stays resting", () => {
    const { sim } = setup({ schedule });
    start(sim);
    sim.advanceTo(Temporal.Instant.from("2026-12-23T17:00:00Z"));
    expect(sim.nextDeadline()).toMatchObject({ kind: "game_day_start_check" });
    sim.advanceTo(Temporal.Instant.from("2026-12-24T07:00:00Z"));
    expect(sim.events.at(-1)?.type).toBe("GameDayStartCheckOpened");
    expect(clockStateOf(sim.state)).toBe("resting");
    expect(sim.state.dayStart?.opened).toBe(true);
    // Hours pass; nothing starts the day by itself.
    sim.advanceTo(Temporal.Instant.from("2026-12-24T12:00:00Z"));
    expect(clockStateOf(sim.state)).toBe("resting");
    expect(sim.nextDeadline()).toBeUndefined();
  });

  test("every team confirming once starts the day, even early", () => {
    const { clock, sim } = setup({ schedule });
    start(sim);
    ok(sim, intent("EndGameDay", {}), HOST);
    clock.set(Temporal.Instant.from("2026-12-24T05:00:00Z"));
    expect(ok(sim, intent("ConfirmGameDayStart"), A2)).toEqual([
      "GameDayStartConfirmed",
    ]);
    // First confirmation opens the check.
    expect(sim.state.dayStart?.opened).toBe(true);
    // Second member of the same team is not needed.
    expect(code(sim, intent("ConfirmGameDayStart"), HOST)).toBe(
      "error.team_already_confirmed",
    );
    ok(sim, intent("ConfirmGameDayStart"), B2);
    expect(clockStateOf(sim.state)).toBe("resting");
    expect(ok(sim, intent("ConfirmGameDayStart"), C1)).toEqual([
      "GameDayStartConfirmed",
      "GameDayStarted",
    ]);
    expect(clockStateOf(sim.state)).toBe("active");
    expect(currentDay(sim.state)).toMatchObject({
      index: 2,
      startedBy: "team_confirmations",
    });
    expect(currentDay(sim.state)!.startConfirmations.map((c) => c.teamId))
      .toEqual([A, B, C]);
    expect(sim.state.rests[0]).toMatchObject({
      afterDay: 1,
      endedAt: clock.now(),
    });
  });

  test("confirmations before the scheduled start count", () => {
    const { sim } = setup({ schedule });
    start(sim);
    sim.advanceTo(Temporal.Instant.from("2026-12-23T17:00:00Z"));
    ok(sim, intent("ConfirmGameDayStart"), A2);
    ok(sim, intent("ConfirmGameDayStart"), B1);
    // The scheduled start now finds the check already open.
    sim.advanceTo(Temporal.Instant.from("2026-12-24T07:00:00Z"));
    expect(sim.events.some((e) => e.type === "GameDayStartCheckOpened"))
      .toBe(false);
    ok(sim, intent("ConfirmGameDayStart"), C1);
    expect(clockStateOf(sim.state)).toBe("active");
  });

  test("spectators and active games cannot confirm", () => {
    const { sim } = setup({ schedule });
    start(sim);
    expect(code(sim, intent("ConfirmGameDayStart"), A2)).toBe(
      "error.game_not_resting",
    );
    ok(sim, intent("EndGameDay", {}), HOST);
    expect(code(sim, intent("ConfirmGameDayStart"), SPEC)).toBe(
      "error.not_a_player",
    );
  });

  test("the host starts the day at any time, with confirmation, if a team is missing", () => {
    const { sim } = setup({ schedule });
    start(sim);
    ok(sim, intent("EndGameDay", {}), HOST);
    ok(sim, intent("ConfirmGameDayStart"), A2);
    expect(code(sim, intent("HostStartGameDay", { confirmed: true }), B1))
      .toBe("error.not_host");
    expect(code(sim, intent("HostStartGameDay", { confirmed: false }), HOST))
      .toBe("error.confirmation_required");
    expect(clockStateOf(sim.state)).toBe("resting");
    expect(ok(sim, intent("HostStartGameDay", { confirmed: true }), HOST))
      .toEqual(["GameDayStarted"]);
    expect(currentDay(sim.state)).toMatchObject({
      index: 2,
      startedBy: "host",
    });
    expect(currentDay(sim.state)!.plannedEndAt?.toInstant()).toEqual(
      Temporal.Instant.from("2026-12-24T17:00:00Z"),
    );
  });

  test("the host can start a day with no schedule and no confirmations", () => {
    const { clock, sim } = setup();
    start(sim);
    ok(sim, intent("EndGameDay", {}), HOST);
    expect(sim.nextDeadline()).toBeUndefined();
    clock.advance(hours(12));
    ok(sim, intent("HostStartGameDay", { confirmed: true }), HOST);
    expect(clockStateOf(sim.state)).toBe("active");
    expect(currentDay(sim.state)).toMatchObject({
      index: 2,
      plannedEndAt: null,
    });
  });

  test("the second day ends on its own schedule", () => {
    const { sim } = setup({ schedule });
    start(sim);
    sim.advanceTo(Temporal.Instant.from("2026-12-24T07:00:00Z"));
    ok(sim, intent("HostStartGameDay", { confirmed: true }), HOST);
    expect(sim.nextDeadline()).toMatchObject({ kind: "game_day_end" });
    sim.advanceTo(Temporal.Instant.from("2026-12-24T17:00:00Z"));
    expect(clockStateOf(sim.state)).toBe("resting");
    expect(sim.state.dayStart?.dayIndex).toBe(3);
    // No third scheduled day, so there is no start check to open.
    expect(sim.nextDeadline()).toBeUndefined();
  });

  test("a day started after its scheduled end has no planned end", () => {
    const { clock, sim } = setup({ schedule });
    start(sim);
    ok(sim, intent("EndGameDay", {}), HOST);
    clock.set(Temporal.Instant.from("2026-12-24T18:00:00Z"));
    ok(sim, intent("HostStartGameDay", { confirmed: true }), HOST);
    expect(currentDay(sim.state)!.plannedEndAt).toBeNull();
  });

  test("players mark themselves back at their positions during a rest", () => {
    const { sim } = setup({ schedule });
    start(sim);
    ok(sim, intent("EndGameDay", {}), HOST);
    ok(sim, intent("ConfirmBackAtPosition"), B1);
    expect(
      currentDay(sim.state)!.resumePositions.find((p) => p.membershipId === B1)
        ?.confirmedBackAt,
    ).not.toBeNull();
  });

  test("rest time freezes the game clock and the hider clock", () => {
    const { clock, sim } = setup({ schedule });
    start(sim);
    sim.advanceTo(Temporal.Instant.from("2026-12-23T10:00:00Z"));
    // Seeking began at 09:00.
    const run = {
      seekingStartedAt: Temporal.Instant.from("2026-12-23T09:00:00Z"),
      stoppedAt: null,
    };
    sim.advanceTo(Temporal.Instant.from("2026-12-24T08:00:00Z"));
    ok(sim, intent("HostStartGameDay", { confirmed: true }), HOST);
    clock.advance(minutes(30));
    // 09:00-17:00 on day 1 (8 h), then 08:00-08:30 on day 2.
    expect(
      mins(hiderClock(run, clock.now(), exclusionsOf(sim.state))),
    ).toBe(8 * 60 + 30);
  });
});

describe("hard-out", () => {
  const hardOutAt = zoned("2026-12-23T20:00:00Z");

  test("ends the game from active play", () => {
    const { clock, sim } = setup({ hardOutAt });
    start(sim);
    expect(sim.nextDeadline()).toEqual({
      at: hardOutAt.toInstant(),
      kind: "hard_out",
    });
    sim.advanceTo(Temporal.Instant.from("2026-12-23T19:59:00Z"));
    expect(sim.state.status).toBe("in_progress");
    sim.advanceTo(Temporal.Instant.from("2026-12-23T21:00:00Z"));
    expect(sim.state.status).toBe("completed");
    expect(sim.state.endReason).toBe("hard_out");
    expect(sim.state.endedAt).toEqual(hardOutAt.toInstant());
    expect(sim.events.slice(-2).map((e) => e.type)).toEqual([
      "HardOutReached",
      "GameEnded",
    ]);
    expect(sim.events.at(-2)!.payload).toEqual({ runPolicy: "score_as_found" });
    expect(clock.now()).toEqual(Temporal.Instant.from("2026-12-23T21:00:00Z"));
    expect(sim.nextDeadline()).toBeUndefined();
  });

  test("pauses do not delay it", () => {
    const { sim } = setup({ hardOutAt });
    start(sim);
    pause(sim, B1);
    expect(sim.nextDeadline()?.kind).toBe("hard_out");
    sim.advanceTo(Temporal.Instant.from("2026-12-23T20:00:00Z"));
    expect(sim.state.status).toBe("completed");
    expect(sim.state.endReason).toBe("hard_out");
  });

  test("rests do not delay it", () => {
    const { sim } = setup({
      hardOutAt: zoned("2026-12-24T09:00:00Z"),
      schedule: [
        day(1, "2026-12-23T08:00:00Z", "2026-12-23T17:00:00Z"),
        day(2, "2026-12-24T07:00:00Z", "2026-12-24T17:00:00Z"),
      ],
    });
    start(sim);
    sim.advanceTo(Temporal.Instant.from("2026-12-24T09:00:00Z"));
    expect(sim.state.status).toBe("completed");
    expect(sim.events.at(-1)).toMatchObject({
      type: "GameEnded",
      payload: { reason: "hard_out" },
    });
  });

  test("hard-out wins over a day end at the same instant", () => {
    const { sim } = setup({
      hardOutAt: zoned("2026-12-23T17:00:00Z"),
      schedule: [day(1, "2026-12-23T08:00:00Z", "2026-12-23T17:00:00Z")],
    });
    start(sim);
    sim.advanceTo(Temporal.Instant.from("2026-12-23T17:00:00Z"));
    expect(sim.state.status).toBe("completed");
    expect(sim.events.some((e) => e.type === "GameDayEnded")).toBe(false);
  });

  test("an ended game takes no more intents; the clocks are stopped", () => {
    const { sim } = setup({ hardOutAt });
    start(sim);
    sim.advanceTo(Temporal.Instant.from("2026-12-23T20:00:00Z"));
    expect(code(sim, intent("Pause", { reason: "other" }), B1)).toBe(
      "error.game_not_in_progress",
    );
    expect(gateGameIntent(sim.state)).toEqual({
      code: "error.game_not_in_progress",
    });
    const e = exclusionsOf(sim.state);
    const end = hardOutAt.toInstant();
    expect(mins(elapsed("hiding_period", T0, end.add(hours(5)), e))).toBe(
      12 * 60,
    );
  });

  test("hider clock stops at the hard-out when the run says so", () => {
    const { sim } = setup({ hardOutAt });
    start(sim);
    sim.advanceTo(hardOutAt.toInstant());
    const run = {
      seekingStartedAt: Temporal.Instant.from("2026-12-23T09:00:00Z"),
      stoppedAt: hardOutAt.toInstant(),
    };
    expect(
      mins(
        hiderClock(
          run,
          hardOutAt.toInstant().add(hours(3)),
          exclusionsOf(sim.state),
        ),
      ),
    ).toBe(11 * 60);
  });
});

describe("other ends", () => {
  test("the run machine completes the game", () => {
    const { sim } = setup();
    start(sim);
    expect(code(sim, intent("CompleteGame"), HOST)).toBe("error.system_only");
    expect(ok(sim, intent("CompleteGame"), "system")).toEqual(["GameEnded"]);
    expect(sim.state).toMatchObject({
      status: "completed",
      endReason: "all_runs_complete",
    });
  });

  test("the host abandons the game", () => {
    const { sim } = setup();
    start(sim);
    expect(code(sim, intent("AbandonGame"), B1)).toBe("error.not_host");
    expect(ok(sim, intent("AbandonGame"), HOST)).toEqual(["GameAbandoned"]);
    expect(sim.state).toMatchObject({
      status: "abandoned",
      endReason: "abandoned",
    });
  });

  test("a game can end while paused or resting", () => {
    const { sim } = setup();
    start(sim);
    pause(sim, B1);
    ok(sim, intent("CompleteGame"), "system");
    expect(sim.state.status).toBe("completed");
  });
});

describe("sides follow the run", () => {
  test("a new hider team changes who must approve", () => {
    const { sim } = setup();
    start(sim);
    ok(sim, intent("AssignHiderTeam", { teamId: B }), "system");
    expect(code(sim, intent("AssignHiderTeam", { teamId: B }), HOST)).toBe(
      "error.system_only",
    );
    expect(
      code(sim, intent("AssignHiderTeam", { teamId: team("Z") }), "system"),
    ).toBe("error.unknown_team");
    pause(sim, HOST);
    approve(sim, HOST);
    // B is now the hider team; A and C are seekers.
    approve(sim, A2);
    expect(clockStateOf(sim.state)).toBe("paused");
    approve(sim, B2);
    expect(clockStateOf(sim.state)).toBe("active");
  });
});

describe("schedule helpers", () => {
  test("flags rests shorter than 10 hours", () => {
    expect(
      shortRests([
        day(1, "2026-12-23T08:00:00Z", "2026-12-23T20:00:00Z"),
        day(2, "2026-12-24T04:00:00Z", "2026-12-24T20:00:00Z"),
        day(3, "2026-12-25T06:00:00Z", "2026-12-25T20:00:00Z"),
      ]),
    ).toEqual([1]);
  });

  test("rejects overlap and numbering gaps", () => {
    const now = T0;
    expect(
      scheduleProblem([
        day(1, "2026-12-23T08:00:00Z", "2026-12-23T20:00:00Z"),
        day(2, "2026-12-23T19:00:00Z", "2026-12-24T20:00:00Z"),
      ], now),
    ).toBe("error.schedule_overlap");
    expect(
      scheduleProblem(
        [day(2, "2026-12-23T08:00:00Z", "2026-12-23T20:00:00Z")],
        now,
      ),
    ).toBe("error.schedule_index");
    expect(scheduleProblem([], now)).toBeNull();
  });
});

describe("replay", () => {
  test("folding the stream rebuilds the same state", () => {
    const { clock, sim } = setup({
      hardOutAt: zoned("2026-12-25T20:00:00Z"),
      schedule: [
        day(1, "2026-12-23T08:00:00Z", "2026-12-23T17:00:00Z"),
        day(2, "2026-12-24T07:00:00Z", "2026-12-24T17:00:00Z"),
      ],
    });
    start(sim);
    clock.advance(hours(1));
    pause(sim, B1);
    clock.advance(minutes(5));
    approve(sim, B1);
    approve(sim, A2);
    sim.advanceTo(Temporal.Instant.from("2026-12-23T17:00:00Z"));
    ok(sim, intent("ConfirmGameDayStart"), A2);
    ok(sim, intent("ConfirmGameDayStart"), B1);
    ok(sim, intent("ConfirmGameDayStart"), C1);
    pause(sim, C1);
    ok(sim, intent("ForceResume", { confirmed: true }), HOST);
    sim.advanceTo(Temporal.Instant.from("2026-12-25T20:00:00Z"));
    const rebuilt: GameState = replay(
      gameMachine,
      initialGameState(sim.state.config),
      sim.events as GameLifecycleEvent[],
    );
    expect(rebuilt).toEqual(sim.state);
    expect(sim.state.status).toBe("completed");
  });
});

describe("visibility of the lifecycle events (01 §9)", () => {
  const SEEKER = { class: "seeker_side" } as const;
  const HIDER = { class: "hider_team" } as const;
  const SPECTATOR = { class: "spectator" } as const;
  const user = (m: MembershipId) =>
    ({ class: "user_private", membership: m }) as const;

  const CANARY = "fix-CANARY";

  function stopped(how: "pause" | "day") {
    const { sim } = setup({
      schedule: [day(1, "2026-12-23T08:00:00Z", "2026-12-23T17:00:00Z")],
    });
    start(sim);
    const fixes = activeFixes();
    if (how === "pause") {
      ok(sim, intent("Pause", { reason: "safety", resumeFixes: fixes }), B1);
    } else {
      ok(sim, intent("EndGameDay", { resumeFixes: fixes }), HOST);
    }
    return sim.events;
  }

  function activeFixes() {
    return [HOST, A2, B1, B2, C1].map((m) => ({
      membershipId: m,
      fixId: `${CANARY}-${m}` as Id<"Fix">,
    }));
  }

  test.each(["pause", "day"] as const)(
    "%s: the public event never carries positions",
    (how) => {
      const events = stopped(how);
      const head = events.find((e) =>
        e.type === "GamePaused" || e.type === "GameDayEnded"
      )!;
      expect(head.visibility).toBe("public");
      for (const viewer of [HIDER, SEEKER, SPECTATOR]) {
        const p = gameVisibility.project(head, viewer);
        expect(p?.view).toBe("full");
        expect(JSON.stringify(p)).not.toContain("CANARY");
      }
    },
  );

  test.each(["pause", "day"] as const)(
    "%s: each player's position is on their own stream only",
    (how) => {
      const events = stopped(how);
      const pins = events.filter((e) => e.type === "ResumePositionPinned");
      expect(pins).toHaveLength(5);
      for (const pin of pins) {
        expect(pin.visibility).toBe("actor_only");
        const owner = (pin.payload as { membershipId: MembershipId })
          .membershipId;
        // The owner sees the full position.
        const own = gameVisibility.project(pin, user(owner));
        expect(own?.view).toBe("full");
        expect(JSON.stringify(own)).toContain(CANARY);
        // Nobody else does: not another member, not a side, not a spectator.
        for (
          const other of [HOST, A2, B1, B2, C1, SPEC].filter((m) => m !== owner)
        ) {
          expect(gameVisibility.project(pin, user(other))).toBeNull();
        }
        for (const viewer of [HIDER, SEEKER, SPECTATOR]) {
          expect(gameVisibility.project(pin, viewer)).toBeNull();
        }
      }
    },
  );

  test("every other lifecycle event is public", () => {
    const table = gameVisibility.table();
    for (const type of Object.keys(gameLifecycleVisibility)) {
      const v = table[type as keyof typeof table];
      expect(v, type).toBe(
        type === "ResumePositionPinned" ? "actor_only" : "public",
      );
    }
  });

  test("stamped visibility matches the rule", () => {
    const { sim } = setup();
    start(sim);
    pause(sim, B1);
    for (const e of sim.events) {
      expect(e.visibility).toBe(gameVisibility.table()[e.type]);
    }
  });
});
