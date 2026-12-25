// The server's geo engine: map versions on demand, the rules `GeoPort` for a
// game, curse condition checks, and the replay log behind both (05 §2.5).
import {
  type ConditionResult,
  type CurseContext,
  detectEndGame,
  type EndGameDetection,
  evaluateCurseConditions,
  type Fix,
  type SeekerTrack,
  type ZoneSpec,
} from "@jetlag/geo";
import type {
  CardDef,
  CurseConditionPort,
  GeoPort,
  TimeTrapPort,
  UnitSystem,
} from "@jetlag/rules";
import type { Logger } from "../log.ts";
import { EngineCurseConditions } from "./conditions.ts";
import type { GeoMap, GeoMaps, MapLease } from "./maps.ts";
import { EngineGeoPort } from "./port.ts";
import { EngineTimeTraps } from "./timetrap.ts";
import {
  checkRecord,
  GEO_ENGINE_VERSION,
  type ReplayCheck,
  type ReplayLog,
} from "./replay.ts";

export interface GameGeoOptions {
  gameId: string;
  /** The game's pinned map version (`mv_...`). */
  mapVersionId: string;
  /** The seekers' tracks now. */
  seekers(): readonly SeekerTrack[];
  now(): Temporal.Instant;
  /** The hider's locked station id, or `null`. */
  hiderStation(): string | null;
  /** The hider anchor's latest fix, for the casting conditions. `null`: none. */
  hider(): Fix | null;
}

/** The geo engine for one game, holding its map version until released. */
export class GameGeo {
  readonly port: GeoPort;
  /** The curse casting conditions and ask constraints (RULES-09, RULES-11c). */
  readonly conditions: CurseConditionPort;
  /** Time Trap pass-through over the seekers' tracks (RULES-11a). */
  readonly timeTraps: TimeTrapPort;
  readonly #lease: MapLease;
  readonly #options: GameGeoOptions;
  readonly #replay: ReplayLog;
  readonly #logger: Logger | undefined;

  constructor(
    lease: MapLease,
    options: GameGeoOptions,
    replay: ReplayLog,
    logger: Logger | undefined,
  ) {
    this.#lease = lease;
    this.#options = options;
    this.#replay = replay;
    this.#logger = logger;
    this.port = new EngineGeoPort(lease.map, {
      gameId: options.gameId,
      replay,
      ...(logger === undefined ? {} : { logger }),
      seekers: options.seekers,
      now: options.now,
      hiderStation: options.hiderStation,
    });
    this.conditions = new EngineCurseConditions({
      map: lease.map,
      gameId: options.gameId,
      logger,
      seekers: options.seekers,
      hider: options.hider,
      evaluate: (card, ctx) => this.evaluateConditions(card, ctx),
    });
    this.timeTraps = new EngineTimeTraps(lease.map, options.seekers);
  }

  get map(): GeoMap {
    return this.#lease.map;
  }

  /**
   * Checks the computed conditions of a card's casting costs (02 §5.5) and
   * logs the inputs and results. `conditions.evaluate` calls this.
   */
  evaluateConditions(card: CardDef, ctx: CurseContext): ConditionResult[] {
    const results = evaluateCurseConditions(this.map.map, card, ctx);
    const replayId = this.#replay.append({
      gameId: this.#options.gameId,
      kind: "conditions",
      subject: card.id,
      at: ctx.now,
      mapVersionId: this.map.mapVersionId,
      geoAlgoVersion: this.map.geoAlgoVersion,
      engineVersion: GEO_ENGINE_VERSION,
      inputs: { cardId: card.id, ctx },
      outputs: results,
    });
    this.#logger?.debug("geo.computed", {
      gameId: this.#options.gameId,
      kind: "conditions",
      subject: card.id,
      mapVersionId: this.map.mapVersionId,
      replayId,
      status: "ok",
    });
    return results;
  }

  /**
   * Which seekers are inside the zone and off transit, on the tracks the game
   * has now (02 §5.4). The rules own the debounce: `detected.ready` says the
   * longest streak is long enough for `DetectEndGame`.
   */
  detectEndGame(zone: ZoneSpec, units: UnitSystem): EndGameDetection {
    return detectEndGame(this.map.map, {
      zone,
      units,
      now: this.#options.now(),
      seekers: this.#options.seekers(),
    });
  }

  /** Lets go of the map version. Safe to call twice. */
  release(): void {
    this.#lease.release();
  }
}

export interface GeoEngineOptions {
  maps: GeoMaps;
  replay: ReplayLog;
  logger?: Logger;
}

export class GeoEngine {
  readonly maps: GeoMaps;
  readonly replay: ReplayLog;
  readonly #logger: Logger | undefined;

  constructor(options: GeoEngineOptions) {
    this.maps = options.maps;
    this.replay = options.replay;
    this.#logger = options.logger;
  }

  /** Loads the game's map version if needed and returns the game's engine. */
  async forGame(options: GameGeoOptions): Promise<GameGeo> {
    const lease = await this.maps.acquire(options.mapVersionId);
    return new GameGeo(lease, options, this.replay, this.#logger);
  }

  /**
   * Recomputes every logged computation of a game on the map version it was
   * computed on and compares it with what was stored (05 §2.5.3).
   */
  async verify(gameId: string): Promise<ReplayCheck[]> {
    const checks: ReplayCheck[] = [];
    for (const record of this.replay.list(gameId)) {
      const lease = await this.maps.acquire(record.mapVersionId);
      try {
        checks.push(checkRecord(record, lease.map));
      } finally {
        lease.release();
      }
    }
    return checks;
  }
}
