// The testing intent that ends the hiding period now (`TestSkipHiding`). It is
// refused unless the machine was built with `testTools`, and what it leaves
// behind is what the hiding timeout leaves, plus the audit event.
import { FakeClock, minutes } from "@jetlag/time";
import { describe, expect, test } from "vitest";
import type { Id } from "../harness.ts";
import { Simulation } from "../simulation.ts";
import {
  type GameConfig,
  initialGameState,
  type MembershipId,
  type TeamId,
} from "../game/state.ts";
import { createPlayMachine } from "./machine.ts";
import {
  currentRun,
  defaultRunSettings,
  type GeoPoint,
  initialPlayState,
  type PlayIntent,
  type RunRecord,
  type StationId,
} from "./state.ts";

const T0 = Temporal.Instant.from("2026-12-23T08:00:00Z");
const [A, B] = ["A", "B"] as TeamId[];
const HOST = "host" as MembershipId;
const SEEKER = "b1" as MembershipId;
const SPEC = "spec" as MembershipId;

const config: GameConfig = {
  roster: {
    teams: [A!, B!],
    members: [
      { id: HOST, teamId: A!, role: "player", isHost: true },
      { id: SEEKER, teamId: B!, role: "player", isHost: false },
      { id: SPEC, teamId: null, role: "spectator", isHost: false },
    ],
  },
  timeZone: "Europe/Zurich",
  schedule: [],
  hardOutAt: null,
  hardOutRunPolicy: "score_as_found",
};

const STATION: GeoPoint = { lat: 47.0, lon: 8.0 };
const stations = {
  center: (id: string) => (id === "s1" ? STATION : null),
  distanceMeters: () => 10,
};

let counter = 0;
const intent = (
  type: PlayIntent["type"],
  payload: object = {},
): PlayIntent => ({ type, payload, intentId: `i-${++counter}` }) as PlayIntent;

function setup(testTools: boolean) {
  const clock = new FakeClock(T0);
  const sim = new Simulation(
    createPlayMachine(stations, { testTools }),
    initialPlayState(
      initialGameState(config),
      defaultRunSettings("S", "metric"),
    ),
    clock,
    "game-1" as Id<"Game">,
  );
  return { clock, sim };
}

type Sim = ReturnType<typeof setup>["sim"];

const run = (sim: Sim): RunRecord => currentRun(sim.state)!;

function send(sim: Sim, i: PlayIntent, actor: MembershipId | "system") {
  const r = sim.submit(i, actor);
  return r.ok ? r.events.map((e) => e.type) : r.error.code;
}

/** A game in the hiding period, with a station declared when `declared`. */
function hiding(testTools: boolean, declared: boolean) {
  const t = setup(testTools);
  send(
    t.sim,
    intent("StartGame", {
      hidingOrder: [A, B],
      rngSeedCommitment: "abc",
      startLocation: null,
    }),
    HOST,
  );
  send(t.sim, intent("StartHidingPeriod"), HOST);
  if (declared) {
    send(
      t.sim,
      intent("DeclareStation", {
        stationId: "s1" as StationId,
        anchorFix: null,
      }),
      HOST,
    );
  }
  return t;
}

/** The run with the moments of the end taken out, so two ends compare. */
function timeless(r: RunRecord) {
  return {
    ...r,
    seekingStartedAt: null,
    zones: r.zones.map((z) => ({ ...z, validFrom: null })),
  };
}

describe("TestSkipHiding", () => {
  test("a machine without the test tools refuses it", () => {
    const { sim } = hiding(false, true);
    expect(send(sim, intent("TestSkipHiding"), HOST)).toBe(
      "error.test_tools_disabled",
    );
    expect(run(sim).phase).toBe("hiding_period");
  });

  test("it waits for the hider team's station", () => {
    const { sim } = hiding(true, false);
    expect(send(sim, intent("TestSkipHiding"), SEEKER)).toBe(
      "error.station_not_declared",
    );
    expect(run(sim).phase).toBe("hiding_period");
  });

  test("it is for players, and for the hiding period", () => {
    const planning = setup(true).sim;
    send(
      planning,
      intent("StartGame", {
        hidingOrder: [A, B],
        rngSeedCommitment: "abc",
        startLocation: null,
      }),
      HOST,
    );
    expect(send(planning, intent("TestSkipHiding"), HOST)).toBe(
      "error.hiding_period_not_running",
    );
    const { sim } = hiding(true, true);
    expect(send(sim, intent("TestSkipHiding"), SPEC)).toBe(
      "error.not_a_player",
    );
  });

  test("a seeker can end the period once the station is declared", () => {
    const { clock, sim } = hiding(true, true);
    clock.set(T0.add(minutes(15)));
    expect(send(sim, intent("TestSkipHiding"), SEEKER)).toEqual([
      "TestHidingSkipped",
      "HidingPeriodEnded",
      "ZoneChanged",
    ]);
    expect(run(sim).phase).toBe("seeking");
    expect(run(sim).seekingStartedAt?.toString()).toBe(
      T0.add(minutes(15)).toString(),
    );
    // The deadline is gone with the period.
    expect(sim.nextDeadline()?.kind).not.toBe("hiding_period_end");
    const skipped = sim.events.find((e) => e.type === "TestHidingSkipped")!;
    expect(skipped).toMatchObject({ actor: SEEKER, visibility: "public" });
    expect(
      (skipped.payload as { scheduledEndAt: Temporal.Instant }).scheduledEndAt
        .toString(),
    ).toBe(T0.add(minutes(30)).toString());
  });

  test("the end is the one the timeout makes", () => {
    const skipped = hiding(true, true);
    skipped.clock.set(T0.add(minutes(15)));
    send(skipped.sim, intent("TestSkipHiding"), SEEKER);

    const natural = hiding(true, true);
    natural.sim.advance(minutes(40));

    expect(timeless(run(skipped.sim))).toEqual(timeless(run(natural.sim)));
    expect(skipped.sim.state.game).toEqual(natural.sim.state.game);
    const ends = (sim: Sim) =>
      sim.events
        .filter((e) =>
          e.type === "HidingPeriodEnded" || e.type === "ZoneChanged"
        )
        .map((e) => ({
          type: e.type,
          actor: e.actor,
          visibility: e.visibility,
          zone: e.type === "ZoneChanged"
            ? { ...(e.payload as object), validFrom: null }
            : e.payload,
        }));
    expect(ends(skipped.sim)).toEqual(ends(natural.sim));
  });

  test("it cannot be sent twice", () => {
    const { sim } = hiding(true, true);
    send(sim, intent("TestSkipHiding"), HOST);
    expect(send(sim, intent("TestSkipHiding"), HOST)).toBe(
      "error.hiding_period_not_running",
    );
  });
});
