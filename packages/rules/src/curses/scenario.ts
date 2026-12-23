// Shared setup for the curse scenario tests: the questions scenario plus a
// deck, the curse ports and a hider hand that is known card by card.
import { FakeClock, minutes } from "@jetlag/time";
import type { CardDefId } from "../catalog/card-schema.ts";
import type { CardId } from "../deck/state.ts";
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
  type PlayIntent,
  type RunSettings,
  type StationId,
} from "../run/state.ts";
import { Simulation } from "../simulation.ts";
import type { Size } from "../units.ts";
import { FakeConditions } from "./fake-conditions.ts";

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

const STATIONS: Record<string, GeoPoint> = { s1: { lat: 47.0, lon: 8.0 } };
const stations = {
  center: (id: StationId) => STATIONS[id] ?? null,
  distanceMeters: () => 0,
};

const seed = (n: number) => new Uint8Array(32).fill(n);

export interface Options {
  size?: Size;
  settings?: Partial<RunSettings>;
  /** The byte the curse RNG seed is filled with. Default 9. */
  curseSeed?: number;
}

/** `deck` maps card def ids to copies. */
export function setup(deck: Record<CardDefId, number>, o: Options = {}) {
  const clock = new FakeClock(T0);
  const geo = new FakeGeo();
  const conditions = new FakeConditions();
  const cards: CardsPort = {
    rng: new Rng(seed(7)),
    deck: {
      entries: Object.entries(deck).map(([defId, count]) => ({ defId, count })),
    },
    curseLocked: () => false,
  };
  const machine = createPlayMachine(stations, {
    cards,
    questions: { geo },
    curses: { conditions, rng: new Rng(seed(o.curseSeed ?? 9)) },
  });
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
      defaultRunSettings(o.size ?? "S", "metric", o.settings),
    ),
    clock,
    "game-1" as Id<"Game">,
  );
  return { clock, geo, conditions, sim, machine };
}

export type T = ReturnType<typeof setup>;
export type Sim = T["sim"];
type Actor = string;

export const run = (t: T) => currentRun(t.sim.state)!;
export const curses = (t: T) => run(t).curses.instances;
export const deck = (t: T) => run(t).deck;

export function ok(t: T, i: PlayIntent, actor: Actor = HOST) {
  const r = t.sim.submit(i, actor as never);
  if (!r.ok) throw new Error(`rejected: ${r.error.code}`);
  return r.events.map((e) => e.type);
}

export function code(t: T, i: PlayIntent, actor: Actor = HOST) {
  const r = t.sim.submit(i, actor as never);
  if (r.ok) {
    throw new Error(`expected a rejection, got ${r.events.map((e) => e.type)}`);
  }
  return r.error.code;
}

export const eventsOf = (t: T, type: string) =>
  t.sim.events.filter((e) => e.type === type);

/** A game where the hider (team A) has hidden and seeking has started. */
export function toSeeking(
  deckCounts: Record<CardDefId, number>,
  o: Options = {},
) {
  const t = setup(deckCounts, o);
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
  t.sim.advance(minutes(o.size === "L" ? 180 : o.size === "M" ? 60 : 30));
  if (run(t).phase !== "seeking") throw new Error("not seeking");
  return t;
}

/** The whole draw pile goes to the hand. */
export function drawAll(t: T): void {
  const n = deck(t).drawPile.length;
  ok(
    t,
    intent("ChangeHandLimit", { unlimited: true, cause: "test" }),
    "system",
  );
  ok(
    t,
    intent("GrantDraw", {
      source: { kind: "powerup", cardId: "x" as CardId },
      draw: n,
      keep: "all",
    }),
    "system",
  );
}

/** The `nth` card of `defId` in the hand. */
export function card(t: T, defId: CardDefId, nth = 0): CardId {
  const found = deck(t).hand.filter((c) => c.defId === defId)[nth];
  if (found === undefined) throw new Error(`no ${defId} in hand`);
  return found.id;
}

export const handDefs = (t: T) => deck(t).hand.map((c) => c.defId).sort();
