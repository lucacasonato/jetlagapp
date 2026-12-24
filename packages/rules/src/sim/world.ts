// The world of one simulated game: the roster, the settings, the ports and the
// play machine, all derived from one seed.
import { FakeClock, hours } from "@jetlag/time";
import type { CardDefId } from "../catalog/card-schema.ts";
import { composeDeck, type DeckConfig } from "../catalog/deck-builder.ts";
import { MAP_LAYER_IDS } from "../catalog/map-layers.ts";
import { CorrectingSimulation } from "../corrections/simulation.ts";
import { FAIL, FakeConditions } from "../curses/fake-conditions.ts";
import { cardDef } from "../catalog/all-cards.ts";
import {
  type GameConfig,
  initialGameState,
  type MembershipId,
  type RosterMember,
  type ScheduledGameDay,
  type TeamId,
} from "../game/state.ts";
import type { Id } from "../harness.ts";
import { distanceMeters, FakeGeo } from "../questions/fake-geo.ts";
import { Rng } from "../rng.ts";
import type { CardsPort } from "../run/cards.ts";
import { createPlayMachine, type PlayMachine } from "../run/machine.ts";
import {
  defaultRunSettings,
  type GeoPoint,
  initialPlayState,
  type PlayState,
  type RunSettings,
  type StationId,
} from "../run/state.ts";
import type { Size } from "../units.ts";
import { SimRandom } from "./random.ts";

export const ZONE = "Europe/Zurich";
export const T0 = Temporal.Instant.from("2026-12-23T08:00:00Z");

/** Eight official stations, a kilometre or so apart. */
export const STATION_IDS: readonly StationId[] = Array.from(
  { length: 8 },
  (_, i) => `st-${i + 1}` as StationId,
);

const STATION_POINTS = new Map<string, GeoPoint>(
  STATION_IDS.map((id, i) => [id, { lat: 47 + i * 0.01, lon: 8 }]),
);

export const stationPort = {
  center: (id: StationId): GeoPoint | null => STATION_POINTS.get(id) ?? null,
  distanceMeters,
};

export interface World {
  seed: number;
  rnd: SimRandom;
  clock: FakeClock;
  geo: FakeGeo;
  conditions: FakeConditions;
  sim: CorrectingSimulation;
  machine: PlayMachine;
  initial: PlayState;
  size: Size;
  /** The deck the game started with. */
  deck: DeckConfig;
  teams: readonly TeamId[];
  host: MembershipId;
  spectator: MembershipId;
  /** Intent ids are numbered per game, so the same seed gives the same log. */
  nextIntentId(): string;
}

const cardIdsWithConditions = (): string[] => {
  const ids = new Set<string>();
  const defs = composeDeck(["base"]).config.entries.map((e) =>
    cardDef(e.defId)
  );
  for (const d of defs) {
    for (const c of d?.costs ?? []) {
      if (c.type === "condition") ids.add(c.id);
    }
  }
  return [...ids].sort();
};

const CONDITION_IDS = cardIdsWithConditions();

/** A game of 2 or 3 teams with 1 to 3 players each, a host and a spectator. */
function buildRoster(r: SimRandom) {
  const teamCount = r.chance(0.7) ? 3 : 2;
  const teams = (["A", "B", "C"] as const).slice(0, teamCount).map((t) =>
    t as unknown as TeamId
  );
  const members: RosterMember[] = [];
  let n = 0;
  for (const [i, team] of teams.entries()) {
    const size = r.range(1, 3);
    for (let k = 0; k < size; k++) {
      members.push({
        id: (i === 0 && k === 0 ? "host" : `p${++n}`) as MembershipId,
        teamId: team,
        role: "player",
        isHost: i === 0 && k === 0,
      });
    }
  }
  members.push({
    id: "spectator" as MembershipId,
    teamId: null,
    role: "spectator",
    isHost: false,
  });
  return { teams, members };
}

function buildSchedule(r: SimRandom): ScheduledGameDay[] {
  const days = r.weighted([[0, 3], [1, 2], [2, 3], [3, 2]] as const);
  const out: ScheduledGameDay[] = [];
  let start = T0.subtract(hours(1));
  for (let i = 0; i < days; i++) {
    const end = start.add(hours(r.range(6, 14)));
    out.push({
      index: i + 1,
      startsAt: start.toZonedDateTimeISO(ZONE),
      endsAt: end.toZonedDateTimeISO(ZONE),
    });
    start = end.add(hours(r.range(8, 12)));
  }
  return out;
}

export interface WorldOptions {
  /** Force a size, instead of drawing one from the seed. */
  size?: Size;
}

export function createWorld(seed: number, options: WorldOptions = {}): World {
  const rnd = new SimRandom(seed);
  const roster = buildRoster(rnd);
  const size: Size = options.size ?? rnd.pick(["S", "M", "L"] as const);
  const settings: Partial<RunSettings> = {
    units: rnd.chance(0.5) ? "metric" : "imperial",
    rotations: roster.teams.length === 2 && rnd.chance(0.25) ? 2 : 1,
    planningAutoStart: rnd.chance(0.7),
    announceEndGameToSeekers: rnd.chance(0.3),
    randomizeIncludesCustomRadar: rnd.chance(0.3),
    curseLock: rnd.chance(0.7) ? "strict" : "gating_only",
    diceMode: rnd.pick(["server", "physical", "either"] as const),
  };
  const schedule = buildSchedule(rnd);
  const hardOut = rnd.chance(0.35)
    ? T0.add(hours(rnd.range(6, 60))).toZonedDateTimeISO(ZONE)
    : null;
  const config: GameConfig = {
    roster: { teams: roster.teams, members: roster.members },
    timeZone: ZONE,
    schedule,
    hardOutAt: hardOut,
    hardOutRunPolicy: rnd.chance(0.5) ? "score_as_found" : "void_run",
  };

  const clock = new FakeClock(T0);
  const geo = new FakeGeo();
  geo.transit = {
    onMovingTransit: rnd.chance(0.4),
    routePattern: rnd.chance(0.6) ? "route-1" : null,
  };
  for (const layer of MAP_LAYER_IDS) {
    if (rnd.chance(0.04)) geo.missingLayers.add(layer);
  }
  const conditions = new FakeConditions();
  for (const id of CONDITION_IDS) {
    if (rnd.chance(0.2)) conditions.results.set(id, FAIL);
  }

  const bytes = (n: number) => {
    const b = new Uint8Array(32);
    for (let i = 0; i < 32; i++) b[i] = (rnd.int(256) + n) & 255;
    return b;
  };
  const deck = composeDeck(["base"]).config;
  const cards: CardsPort = {
    rng: new Rng(bytes(1)),
    deck,
    curseLocked: () => false,
  };
  const log: { events: readonly never[] } = { events: [] };
  const machine = createPlayMachine(stationPort, {
    cards,
    questions: { geo },
    curses: { conditions, rng: new Rng(bytes(2)) },
    log: () => log.events as never,
  });
  const initial = initialPlayState(
    initialGameState(config),
    defaultRunSettings(size, settings.units ?? "metric", settings),
  );
  const sim = new CorrectingSimulation(
    machine,
    initial,
    clock,
    `game-${seed}` as Id<"Game">,
  );
  log.events = sim.events as never;

  let intents = 0;
  return {
    seed,
    rnd,
    clock,
    geo,
    conditions,
    sim,
    machine,
    initial,
    size,
    deck,
    teams: roster.teams,
    host: "host" as MembershipId,
    spectator: "spectator" as MembershipId,
    nextIntentId: () => `sim-${seed}-${++intents}`,
  };
}

/** Card def ids the simulated deck holds. */
export function deckDefIds(w: World): CardDefId[] {
  return w.deck.entries.filter((e) => e.count > 0).map((e) => e.defId);
}
