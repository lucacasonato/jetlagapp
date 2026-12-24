// The world of one simulated game: the roster, the settings, the ports and the
// play machine, all derived from one seed.
import { FakeClock, hours } from "@jetlag/time";
import type { CardDefId } from "../catalog/card-schema.ts";
import { composeDeck, type DeckConfig } from "../catalog/deck-builder.ts";
import { MAP_LAYER_IDS } from "../catalog/map-layers.ts";
import { CorrectingSimulation } from "../corrections/simulation.ts";
import {
  AREA_BAN,
  BLIND_WANDERER,
  FREEWHEELER,
  GRASS_TOUCHER,
  REWIND,
} from "../curses/constraints.ts";
import { FAIL, FakeConditions } from "../curses/fake-conditions.ts";
import { cardDef } from "../catalog/all-cards.ts";
import { EXPANSION_CARDS } from "../catalog/expansion-cards.ts";
import type { PassThroughResult, TimeTrapPort } from "../powerups/ports.ts";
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

/**
 * The deck a game plays with. `focus` is the full deck with only a few
 * expansion curses left in it, so each of the fifty comes up often over many
 * games.
 */
export type DeckKind = "base" | "full" | "focus";

/** A time trap classifier the simulator steers: the seekers' tracks. */
export class FakePasses implements TimeTrapPort {
  /** The first pass of a seeker through each station. */
  readonly passes = new Map<StationId, Temporal.Instant>();

  passThrough(request: {
    stationId: StationId;
    since: Temporal.Instant;
  }): PassThroughResult {
    const at = this.passes.get(request.stationId);
    if (at === undefined || Temporal.Instant.compare(at, request.since) < 0) {
      return { passed: false, passedAt: null };
    }
    return { passed: true, passedAt: at };
  }
}

export interface World {
  seed: number;
  rnd: SimRandom;
  clock: FakeClock;
  geo: FakeGeo;
  conditions: FakeConditions;
  passes: FakePasses;
  deckKind: DeckKind;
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
  const defs = composeDeck(["base", "expansion1"]).config.entries.map((e) =>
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
  /** Force a deck, instead of deriving one from the seed. */
  deck?: DeckKind;
}

const EXPANSION_CURSES = EXPANSION_CARDS.filter((c) => c.kind === "curse")
  .map((c) => c.id);

/**
 * The deck of a seed: 1 in 4 games plays the base deck, 5 in 12 a focus
 * deck, the rest the full deck. The kind comes from the seed alone, so it
 * does not move the rest of the game.
 */
export function deckKindOf(seed: number): DeckKind {
  const k = seed % 12;
  return k < 3 ? "base" : k < 8 ? "focus" : "full";
}

/**
 * The deck of a game. A focus deck keeps nine expansion curses: five in a
 * window that moves with the seed, so ten consecutive focus rounds cover all
 * of them, and four more that always stay in.
 */
export function composeSimDeck(seed: number, kind: DeckKind): DeckConfig {
  if (kind === "base") return composeDeck(["base"]).config;
  const full = composeDeck(["base", "expansion1"]).config;
  if (kind === "full") return full;
  const n = EXPANSION_CURSES.length;
  const start = (Math.floor(seed / 12) * 5) % n;
  const keep = new Set<string>([
    ...Array.from({ length: 5 }, (_, i) => EXPANSION_CURSES[(start + i) % n]!),
    "x_curse_trickster",
    "x_curse_empty_mind",
    // These two are paid with a Veto and a Randomize, which the hider plays.
    "x_curse_void",
    "x_curse_chasm",
  ]);
  return {
    entries: full.entries.map((e) =>
      EXPANSION_CURSES.includes(e.defId) && !keep.has(e.defId)
        ? { ...e, count: 0 }
        : e
    ),
  };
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
  const passes = new FakePasses();
  for (const id of CONDITION_IDS) {
    if (rnd.chance(0.2)) conditions.results.set(id, FAIL);
  }

  const bytes = (n: number) => {
    const b = new Uint8Array(32);
    for (let i = 0; i < 32; i++) b[i] = (rnd.int(256) + n) & 255;
    return b;
  };
  const deckKind = options.deck ?? deckKindOf(seed);
  const deck = composeSimDeck(seed, deckKind);
  const cards: CardsPort = {
    rng: new Rng(bytes(1)),
    deck,
    curseLocked: () => false,
  };
  const log: { events: readonly never[] } = { events: [] };
  const machine = createPlayMachine(stationPort, {
    cards,
    questions: { geo },
    curses: {
      conditions,
      rng: new Rng(bytes(2)),
      stationKnown: (id) => STATION_POINTS.has(id),
    },
    timeTraps: passes,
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
  const world: World = {
    seed,
    rnd,
    clock,
    geo,
    conditions,
    passes,
    deckKind,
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
  moveConstraints(world);
  return world;
}

/**
 * What the condition port says about the next-question constraints of the
 * expansion curses (Rewind, Grass-Toucher, Blind Wanderer, Freewheeler,
 * Plagued Word): mostly a pass, now and then a cross, a classifier that says
 * "on transit", a missing layer or no seeker position at all.
 */
export function moveConstraints(w: World): void {
  const r = w.rnd;
  const c = w.conditions;
  c.constraints.clear();
  for (const id of [REWIND, GRASS_TOUCHER, BLIND_WANDERER, AREA_BAN]) {
    const roll = r.next();
    if (roll < 0.2) {
      c.constraints.set(id, { check: "computed", pass: false, facts: {} });
    } else if (roll < 0.3) {
      c.constraints.set(id, { check: "asserted", reason: "layer_missing" });
    }
  }
  const hint = r.weighted(
    [["off_transit", 3], ["on_transit", 2], ["unknown", 1]] as const,
  );
  c.constraints.set(FREEWHEELER, { check: "classifier", hint });
  c.centroid = r.chance(0.9) ? { lat: 47 + r.next() * 0.05, lon: 8 } : null;
}

/** Card def ids the simulated deck holds. */
export function deckDefIds(w: World): CardDefId[] {
  return w.deck.entries.filter((e) => e.count > 0).map((e) => e.defId);
}
