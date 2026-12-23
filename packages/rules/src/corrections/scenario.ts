// Shared setup for the correction scenario tests: the curse scenario's machine
// (deck, questions, curses) plus the event log port and a simulation that
// re-folds after a correction, like the server does.
import { FakeClock } from "@jetlag/time";
import type { CardDefId } from "../catalog/card-schema.ts";
import { FakeConditions } from "../curses/fake-conditions.ts";
import { initialGameState } from "../game/state.ts";
import type { Id } from "../harness.ts";
import { FakeGeo } from "../questions/fake-geo.ts";
import {
  A,
  B,
  C,
  HOST,
  intent,
  roster,
  T0,
  ZONE,
} from "../questions/scenario.ts";
import { Rng } from "../rng.ts";
import type { CardsPort } from "../run/cards.ts";
import { createPlayMachine } from "../run/machine.ts";
import {
  currentRun,
  defaultRunSettings,
  type GeoPoint,
  initialPlayState,
  type PlayEvent,
  type PlayIntent,
  type RunSettings,
  type StationId,
} from "../run/state.ts";
import { minutes } from "@jetlag/time";
import { CorrectingSimulation } from "./simulation.ts";

export {
  A2,
  B1,
  B2,
  C1,
  HOST,
  intent,
  SPEC,
  T0,
} from "../questions/scenario.ts";

const STATIONS: Record<string, GeoPoint> = {
  s1: { lat: 47.0, lon: 8.0 },
  s2: { lat: 47.01, lon: 8.0 },
};
const stations = {
  center: (id: StationId) => STATIONS[id] ?? null,
  distanceMeters: () => 0,
};
const seed = (n: number) => new Uint8Array(32).fill(n);

export function setup(
  deck: Record<CardDefId, number>,
  settings: Partial<RunSettings> = {},
) {
  const clock = new FakeClock(T0);
  const geo = new FakeGeo();
  const cards: CardsPort = {
    rng: new Rng(seed(7)),
    deck: {
      entries: Object.entries(deck).map(([defId, count]) => ({ defId, count })),
    },
    curseLocked: () => false,
  };
  const log: { events: readonly PlayEvent[] } = { events: [] };
  const machine = createPlayMachine(stations, {
    cards,
    questions: { geo },
    curses: { conditions: new FakeConditions(), rng: new Rng(seed(9)) },
    log: () => log.events,
  });
  const sim = new CorrectingSimulation(
    machine,
    initialPlayState(
      initialGameState({
        roster,
        timeZone: ZONE,
        schedule: [],
        hardOutAt: null,
        hardOutRunPolicy: "score_as_found",
      }),
      defaultRunSettings("S", "metric", settings),
    ),
    clock,
    "game-1" as Id<"Game">,
  );
  log.events = sim.events;
  return { clock, geo, sim, machine };
}

export type T = ReturnType<typeof setup>;
export const run = (t: T) => currentRun(t.sim.state)!;
export const runAt = (t: T, n: number) => t.sim.state.runs[n]!;

export function ok(t: T, i: PlayIntent, actor: string = HOST) {
  const r = t.sim.submit(i, actor as never);
  if (!r.ok) throw new Error(`rejected: ${r.error.code}`);
  return r.events.map((e) => e.type);
}

export function code(t: T, i: PlayIntent, actor: string = HOST) {
  const r = t.sim.submit(i, actor as never);
  if (r.ok) {
    throw new Error(`expected a rejection, got ${r.events.map((e) => e.type)}`);
  }
  return r.error.code;
}

export const eventsOf = <K extends PlayEvent["type"]>(
  t: T,
  type: K,
): Extract<PlayEvent, { type: K }>[] =>
  t.sim.events.filter((e) => e.type === type) as Extract<
    PlayEvent,
    { type: K }
  >[];

/** The game running, the hider (team A) hidden and seeking started. */
export function toSeeking(
  deck: Record<CardDefId, number> = { tb_2_3_5: 4, tb_4_6_10: 4 },
) {
  const t = setup(deck);
  ok(
    t,
    intent("StartGame", {
      hidingOrder: [A, B, C],
      rngSeedCommitment: "abc",
      startLocation: null,
    }),
  );
  ok(t, intent("StartHidingPeriod"));
  ok(
    t,
    intent("DeclareStation", { stationId: "s1" as StationId, anchorFix: null }),
  );
  t.sim.advance(minutes(30));
  if (run(t).phase !== "seeking") throw new Error("not seeking");
  return t;
}
