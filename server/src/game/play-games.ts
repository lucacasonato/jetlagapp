// The definitions of the games on this server: one play machine per game, with
// the ports that game needs (05 §2.3, §2.5). The cards and curses draw from
// the game's seed, the questions, curse conditions and time traps run on the
// geo engine over the game's pinned map version, and the positions behind them
// come from the location store.
//
// The actor decides one message at a time, so the wrapper below notes the
// state and the receipt time of the decision in progress and lets the ports
// read them (`hiderStation`, `seekers`, `now`).
import type { DatabaseSync } from "node:sqlite";
import { geodesicDistanceM, type SeekerTrack } from "@jetlag/geo";
import {
  activeRun,
  type CardsPort,
  composeDeck,
  createPlayMachine,
  currentZone,
  type DeckConfig,
  defaultRunSettings,
  initialGameState,
  initialPlayState,
  type PlayEvent,
  type PlayIntent,
  type PlayMachine,
  type PlayState,
  Rng,
  type Seed,
  sideOf,
  type StationPort,
} from "@jetlag/rules";
import type { Clock } from "@jetlag/time";
import { EventStore } from "../db/event-store.ts";
import type { GameGeo, GeoEngine } from "../geo/mod.ts";
import type { Logger } from "../log.ts";
import { cardSets, decodeSettings } from "../rooms/settings.ts";
import { gameConfigOf } from "../rooms/game.ts";
import type { Sample } from "../location/store.ts";
import { eventOf } from "./actor.ts";
import type { GameActor } from "./actor.ts";
import { type PlayDefinition, playDefinition } from "./play.ts";
import type { EndGameReading } from "./system-checks.ts";
import type { DefinitionSource } from "./runtime.ts";

/** What the geo ports read: the positions the location pipeline stored. */
export interface PositionSource {
  /** Samples of an account, oldest first, captured in `[from, to)`. */
  samples(
    gameId: string,
    userId: string,
    from: Temporal.Instant,
    to: Temporal.Instant,
  ): Sample[];
  /** The newest sample of an account, whatever its age. */
  latest(gameId: string, userId: string): Sample | undefined;
}

export interface PlayGamesOptions {
  /** `main.db`. */
  db: DatabaseSync;
  clock: Clock;
  logger?: Logger | undefined;
  /** The game's RNG seed. `null` (no key, no seed): no cards, no curses. */
  seedOf(gameId: string): Promise<Seed | null>;
  /** The geo engine. Without it questions, curse conditions and time traps are off. */
  geo?: GeoEngine | undefined;
  /** Without it the seekers have no tracks and the hider no fix. */
  positions?: () => PositionSource | undefined;
  /** The account behind a membership. */
  userOf(gameId: string, membershipId: string): string | undefined;
  /**
   * Accept the testing intents (`TestSkipHiding`). On for any `APP_ENV` but
   * production; off by default.
   */
  testTools?: boolean | undefined;
  /** Local and test stacks: decks are dealt in the order the room lists them. */
  listedDeckOrder?: boolean | undefined;
}

/** Stations of nowhere: any `DeclareStation` is refused. */
const NO_STATIONS: StationPort = {
  center: () => null,
  distanceMeters: () => Number.NaN,
};

/** A machine that only folds events. For replays that never decide. */
export function foldMachine(): PlayMachine {
  return createPlayMachine(NO_STATIONS);
}

const WINDOW_AFTER = Temporal.Duration.from({ seconds: 31 });
const DEFAULT_WINDOW = Temporal.Duration.from({ hours: 12 });

const trailOf = (s: Sample) => ({
  lat: s.lat,
  lon: s.lng,
  accuracyM: s.accM,
  fixAt: s.at,
  speedMps: s.speed ?? null,
});

/** The room facts a game starts from, as the lifecycle and run machines read them. */
export function initialPlayStateOf(
  db: DatabaseSync,
  gameId: string,
): PlayState {
  const config = gameConfigOf(db)(gameId);
  const settings = decodeSettings(roomRow(db, gameId).settings_json);
  return initialPlayState(
    initialGameState(config),
    defaultRunSettings(settings.size, settings.units, {
      rotations: settings.rotations,
      announceEndGameToSeekers: settings.announceEndGameToSeekers,
      diceMode: settings.inAppDice ? "either" : "physical",
    }),
  );
}

function roomRow(
  db: DatabaseSync,
  gameId: string,
): { settings_json: string; map_version_id: string } {
  const row = db.prepare(
    "SELECT settings_json, map_version_id FROM rooms WHERE id = ?",
  ).get(gameId) as
    | { settings_json: string; map_version_id: string }
    | undefined;
  if (row === undefined) throw new Error("game.room_unavailable");
  return row;
}

/** The deck the room froze: its own list, or the standard deck of the enabled sets. */
export function deckOf(db: DatabaseSync, gameId: string): DeckConfig {
  const settings = decodeSettings(roomRow(db, gameId).settings_json);
  if (settings.deck === null) return composeDeck(cardSets(settings)).config;
  return {
    entries: settings.deck.entries.map((e) => ({
      defId: e.defId as DeckConfig["entries"][number]["defId"],
      count: e.count,
    })),
  };
}

/** A loaded game's geo engine, and what the decision in progress is about. */
interface LiveGeo {
  geo: GameGeo;
  current: { state: PlayState; now: Temporal.Instant };
}

export class PlayDefinitions
  implements DefinitionSource<PlayState, PlayIntent, PlayEvent> {
  readonly #o: PlayGamesOptions;
  readonly #store: EventStore;
  readonly #live = new Map<string, LiveGeo>();

  constructor(options: PlayGamesOptions) {
    this.#o = options;
    this.#store = new EventStore(options.db);
  }

  async forGame(gameId: string): Promise<PlayDefinition> {
    const { db, logger } = this.#o;
    const initial = initialPlayStateOf(db, gameId);
    const room = roomRow(db, gameId);
    const seed = await this.#o.seedOf(gameId);
    if (seed === null) logger?.warn("game.no_seed", { gameId });

    // What the decision in progress is about.
    const current = { state: initial, now: this.#o.clock.now() };
    const geo = await this.#geoOf(gameId, room.map_version_id, current);
    if (geo !== undefined) this.#live.set(gameId, { geo, current });
    const stations = geo === undefined ? NO_STATIONS : stationsOf(geo);

    const cards: CardsPort | undefined = seed === null ? undefined : {
      rng: new Rng(seed),
      deck: deckOf(db, gameId),
      curseLocked: () => false,
      ...(this.#o.listedDeckOrder === true ? { listedOrder: true } : {}),
    };
    const machine = createPlayMachine(stations, {
      testTools: this.#o.testTools === true,
      ...(cards === undefined ? {} : { cards }),
      ...(geo === undefined ? {} : { questions: { geo: geo.port } }),
      ...(geo === undefined || seed === null ? {} : {
        curses: {
          conditions: geo.conditions,
          rng: new Rng(seed),
          stationKnown: (id: string) =>
            geo.map.prepared.index.stations.indexOf(id) >= 0,
        },
      }),
      ...(geo === undefined ? {} : { timeTraps: geo.timeTraps }),
      log: () =>
        this.#store.read(gameId).map((e) =>
          eventOf({ eventSchemaVersion: 1 }, e) as PlayEvent
        ),
    });
    const noting: PlayMachine = {
      decide(state, intent, ctx) {
        current.state = state;
        current.now = ctx.now;
        return machine.decide(state, intent, ctx);
      },
      evolve: machine.evolve,
      nextDeadlines: machine.nextDeadlines,
    };
    return playDefinition(noting, () => initial, () => this.release(gameId));
  }

  /**
   * What the seekers' tracks say about the end game at `now` (02 §5.4), or
   * `undefined` when the game has no map or no hiding zone. It reads `state`,
   * which the decisions of the actor are not reading at the same time.
   */
  endGameReading(
    gameId: string,
    state: PlayState,
    now: Temporal.Instant,
  ): EndGameReading | undefined {
    const live = this.#live.get(gameId);
    const zone = (() => {
      const run = activeRun(state);
      return run === undefined ? undefined : currentZone(run);
    })();
    if (live === undefined || zone === undefined) return undefined;
    live.current.state = state;
    live.current.now = now;
    const { detected } = live.geo.detectEndGame(zone, state.settings.units);
    return detected === null ? undefined : detected;
  }

  /** Lets go of the game's map version. Safe to call twice. */
  release(gameId: string): void {
    this.#live.get(gameId)?.geo.release();
    this.#live.delete(gameId);
  }

  /**
   * Releases the map version when the game ends, or at once if it has
   * ended. The map stays loaded for other games that hold it.
   */
  attach(actor: GameActor<PlayState, PlayIntent, PlayEvent>): void {
    const over = () =>
      actor.state.game.status === "completed" ||
      actor.state.game.status === "abandoned";
    if (over()) {
      this.release(actor.gameId);
      return;
    }
    const unsubscribe = actor.subscribe(() => {
      if (!over()) return;
      this.release(actor.gameId);
      unsubscribe();
    });
  }

  async #geoOf(
    gameId: string,
    mapVersionId: string,
    current: { state: PlayState; now: Temporal.Instant },
  ): Promise<GameGeo | undefined> {
    const { geo, logger } = this.#o;
    if (geo === undefined) return undefined;
    const positions = () => this.#o.positions?.();
    const userOf = (membership: string) => this.#o.userOf(gameId, membership);
    try {
      return await geo.forGame({
        gameId,
        mapVersionId,
        now: () => current.now,
        hiderStation: () => current.state.runs.at(-1)?.station ?? null,
        hider: () => {
          const anchor = current.state.runs.at(-1)?.anchor;
          const user = anchor == null ? undefined : userOf(anchor);
          const sample = user === undefined
            ? undefined
            : positions()?.latest(gameId, user);
          return sample === undefined ? null : trailOf(sample);
        },
        seekers: (): SeekerTrack[] => {
          const source = positions();
          if (source === undefined) return [];
          const { state, now } = current;
          const run = state.runs.at(-1);
          const from = run?.planningStartedAt ?? now.subtract(DEFAULT_WINDOW);
          const to = now.add(WINDOW_AFTER);
          const tracks: SeekerTrack[] = [];
          for (const m of state.game.config.roster.members) {
            if (
              m.role !== "player" || m.teamId === null ||
              state.game.leftMembers.includes(m.id) ||
              sideOf(state.game, m) !== "seeker_side"
            ) continue;
            const user = userOf(m.id);
            tracks.push({
              id: m.id,
              samples: user === undefined
                ? []
                : source.samples(gameId, user, from, to).map(trailOf),
            });
          }
          return tracks;
        },
      });
    } catch (error) {
      // The map version is gone or cannot be read: the game goes on without
      // computed answers, and questions are refused.
      logger?.error("game.geo_unavailable", {
        gameId,
        mapVersionId,
        errorName: error instanceof Error ? error.name : "unknown",
      });
      return undefined;
    }
  }
}

/** The referee map's stations as the run lifecycle reads them. */
function stationsOf(geo: GameGeo): StationPort {
  const { stations } = geo.map.prepared.index;
  return {
    center(id) {
      const i = stations.indexOf(id);
      return i < 0 ? null : { lat: stations.lat[i]!, lon: stations.lon[i]! };
    },
    distanceMeters: (a, b) => geodesicDistanceM(a, b),
  };
}
