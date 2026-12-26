// What the admin CLI reads about a game (05 §6.6): the stored log, the state
// the server holds, the seed once the game has ended and the geo replay check.
// Reads only. Every call is written to `admin_audit` with the game id and the
// range read, never with payloads, state, coordinates or the seed.
import type { DatabaseSync } from "node:sqlite";
import type {
  AdminEventPage,
  AdminGame,
  AdminSeed,
  AdminState,
  EndLoadGamesInput,
  EndLoadGamesReport,
  GeoReport,
  ProblemCode,
} from "@jetlag/api";
import type { DomainEvent, Intent } from "@jetlag/rules";
import { seedToHex } from "@jetlag/rules";
import type { Clock } from "@jetlag/time";
import { adminAudit, adminIdOf } from "../auth/audit.ts";
import { EventStore } from "../db/event-store.ts";
import { instantFromDb } from "../db/time.ts";
import type { ReplayCheck } from "../geo/replay.ts";
import { GEO_ENGINE_VERSION } from "../geo/replay.ts";
import { decodeJson, encodeJson } from "./codec.ts";
import { type GameEnder, openLoadGames } from "./admin-end.ts";
import { eventOf } from "./actor.ts";
import type { GameDefinition } from "./definition.ts";

/** A refusal of the admin game service, which the route turns into a problem. */
export class AdminGameError extends Error {
  constructor(readonly code: ProblemCode) {
    super(code);
    this.name = "AdminGameError";
  }
}

/** The part of a running actor that the state route reads. */
export interface LiveGame {
  state: unknown;
  lastSeq: number;
}

export interface AdminGamesOptions<
  S,
  I extends Intent,
  E extends DomainEvent,
> {
  db: DatabaseSync;
  clock: Clock;
  definition: GameDefinition<S, I, E>;
  /**
   * Name of the machine in the CLI's registry (`tools/admin-cli`). The CLI
   * folds the log with the machine of that name.
   */
  machine: string;
  /** The running actor of a game, if one is loaded. Else the state is rebuilt from the store. */
  live?: (gameId: string) => LiveGame | undefined;
  /** The geo engine's replay check (SRV-10). Without it the geo route answers 503. */
  geo?: { verify(gameId: string): Promise<ReplayCheck[]> };
  /**
   * Turns the stored `games.seed` into the 32 seed bytes (decrypts it). Without
   * it the seed route answers `admin.seed_unavailable`.
   */
  openSeed?: (
    stored: Uint8Array,
    gameId: string,
  ) => Uint8Array | Promise<Uint8Array>;
  /** Ends a game (SRV-15). Without it `endLoad` can only list. */
  ender?: GameEnder;
  /** `APP_ENV=production`: `endLoad` then needs `allowProduction`. */
  production?: boolean;
}

interface GameRow {
  id: string;
  rules_version: string;
  geo_engine_version: string;
  content_version: string;
  seed_commitment: string;
  seed: Uint8Array | null;
  started_at: string;
  ended_at: string | null;
}

/** What the routes need, without the machine's type parameters. */
export interface AdminGamesService {
  /** The `admin_users` id of a user, or `null` when they are not an admin. */
  adminId(userId: string): string | null;
  game(adminId: string, gameId: string): AdminGame;
  events(
    adminId: string,
    gameId: string,
    page: { cursor?: string | undefined; limit: number },
  ): AdminEventPage;
  state(adminId: string, gameId: string): AdminState;
  seed(adminId: string, gameId: string): Promise<AdminSeed>;
  geo(adminId: string, gameId: string): Promise<GeoReport>;
  endLoad(
    adminId: string,
    request: EndLoadGamesInput,
  ): Promise<EndLoadGamesReport>;
}

export class AdminGames<S, I extends Intent, E extends DomainEvent>
  implements AdminGamesService {
  readonly #options: AdminGamesOptions<S, I, E>;
  readonly #store: EventStore;

  constructor(options: AdminGamesOptions<S, I, E>) {
    this.#options = options;
    this.#store = new EventStore(options.db);
  }

  adminId(userId: string): string | null {
    return adminIdOf(this.#options.db, userId);
  }

  game(adminId: string, gameId: string): AdminGame {
    const row = this.#row(gameId);
    const { definition, machine } = this.#options;
    this.#audit(adminId, "game.read", { gameId });
    return {
      gameId,
      rulesVersion: row.rules_version,
      geoEngineVersion: row.geo_engine_version,
      contentVersion: row.content_version,
      seedCommitment: row.seed_commitment,
      startedAt: instantFromDb(row.started_at),
      endedAt: row.ended_at === null ? null : instantFromDb(row.ended_at),
      lastSeq: this.#store.lastSeq(gameId),
      machine,
      stateSchemaVersion: definition.stateSchemaVersion,
      eventSchemaVersion: definition.eventSchemaVersion,
      initialState: encodeJson(definition.initialState(gameId)),
    };
  }

  events(
    adminId: string,
    gameId: string,
    page: { cursor?: string | undefined; limit: number },
  ): AdminEventPage {
    this.#row(gameId);
    const afterSeq = page.cursor === undefined ? 0 : Number(page.cursor);
    const rows = this.#store.read(gameId, {
      afterSeq,
      limit: page.limit + 1,
    });
    const items = rows.slice(0, page.limit);
    this.#audit(adminId, "game.events", {
      gameId,
      afterSeq,
      count: items.length,
    });
    return {
      items: items.map((e) => ({
        seq: e.seq,
        type: e.type,
        schemaVersion: e.schemaVersion,
        at: e.at,
        ...(e.receivedAt === undefined ? {} : { receivedAt: e.receivedAt }),
        ...(e.actorUserId === undefined ? {} : { actorUserId: e.actorUserId }),
        ...(e.requestId === undefined ? {} : { requestId: e.requestId }),
        payload: e.payload,
      })),
      nextCursor: rows.length > page.limit ? String(items.at(-1)!.seq) : null,
    };
  }

  state(adminId: string, gameId: string): AdminState {
    this.#row(gameId);
    this.#audit(adminId, "game.state", { gameId });
    const live = this.#options.live?.(gameId);
    if (live !== undefined) {
      return {
        seq: live.lastSeq,
        source: "live",
        state: encodeJson(live.state),
      };
    }
    return { ...this.#stored(gameId), source: "stored" };
  }

  /** Snapshot plus the events after it, without touching the store. */
  #stored(gameId: string): { seq: number; state: AdminState["state"] } {
    const { definition } = this.#options;
    const snapshot = this.#store.latestSnapshot(
      gameId,
      definition.stateSchemaVersion,
    );
    let state: unknown = snapshot === undefined
      ? definition.initialState(gameId)
      : decodeJson(snapshot.state);
    let seq = snapshot?.seq ?? 0;
    const tail = this.#store.read(gameId, { afterSeq: seq }).map((stored) =>
      eventOf<S, I, E>(definition, stored)
    );
    const corrections = definition.corrections;
    if (
      corrections !== undefined && tail.some((e) => corrections.triggers(e))
    ) {
      // A correction changes what came before it: fold the whole log.
      const all = this.#store.read(gameId).map((stored) =>
        eventOf<S, I, E>(definition, stored)
      );
      state = corrections.refold(definition.initialState(gameId), all);
      seq = all.at(-1)?.seq ?? 0;
    } else {
      for (const event of tail) {
        state = definition.machine.evolve(state as S, event);
        seq = event.seq;
      }
    }
    return { seq, state: encodeJson(state) };
  }

  async seed(adminId: string, gameId: string): Promise<AdminSeed> {
    const row = this.#row(gameId);
    if (row.ended_at === null) throw new AdminGameError("admin.game_not_ended");
    const { openSeed } = this.#options;
    if (row.seed === null || openSeed === undefined) {
      throw new AdminGameError("admin.seed_unavailable");
    }
    const seed = await openSeed(row.seed, gameId);
    if (seed.length !== 32) throw new AdminGameError("admin.seed_unavailable");
    this.#audit(adminId, "game.seed", { gameId });
    return { commitment: row.seed_commitment, seed: seedToHex(seed) };
  }

  async geo(adminId: string, gameId: string): Promise<GeoReport> {
    this.#row(gameId);
    const { geo } = this.#options;
    if (geo === undefined) throw new AdminGameError("admin.geo_unavailable");
    let checks: ReplayCheck[];
    try {
      checks = await geo.verify(gameId);
    } catch {
      // A map version that is gone or cannot be loaded.
      throw new AdminGameError("admin.geo_unavailable");
    }
    const mismatches = checks.filter((c) => !c.same).map(({ record }) => ({
      id: record.id,
      kind: record.kind,
      subject: record.subject,
      at: record.at,
      mapVersionId: record.mapVersionId,
      geoAlgoVersion: record.geoAlgoVersion,
      engineVersion: record.engineVersion,
    }));
    this.#audit(adminId, "game.geo_check", {
      gameId,
      checked: checks.length,
      mismatches: mismatches.length,
    });
    return {
      checked: checks.length,
      mismatches,
      engineVersion: GEO_ENGINE_VERSION,
    };
  }

  /**
   * Ends the open games of one load run, or lists them (`dryRun`). Every call
   * is audited, also a refused one, and so is every game that was ended.
   */
  async endLoad(
    adminId: string,
    request: EndLoadGamesInput,
  ): Promise<EndLoadGamesReport> {
    const { run, dryRun, limit } = request;
    const production = this.#options.production === true;
    if (production && !request.allowProduction) {
      this.#audit(adminId, "game.end_load_refused", { run, dryRun });
      throw new AdminGameError("admin.production_refused");
    }
    const { ender } = this.#options;
    if (!dryRun && ender === undefined) {
      throw new AdminGameError("admin.end_unavailable");
    }
    const open = openLoadGames(this.#options.db, run, request.after);
    const page = open.slice(0, limit);
    const games: EndLoadGamesReport["games"] = [];
    let ended = 0;
    let failed = 0;
    for (const gameId of page) {
      if (dryRun || ender === undefined) {
        games.push({ gameId, outcome: "would_end" });
        continue;
      }
      const result = await ender.end(gameId, `admin:end-load:${gameId}`);
      if (result.outcome === "failed") {
        failed++;
        games.push({ gameId, outcome: "failed", code: result.code });
      } else {
        if (result.outcome === "ended") ended++;
        games.push({ gameId, outcome: result.outcome });
      }
      this.#audit(adminId, "game.end", {
        gameId,
        run,
        outcome: result.outcome,
        ...(result.outcome === "failed" ? { code: result.code } : {}),
      });
    }
    this.#audit(adminId, "game.end_load", {
      run,
      dryRun,
      production,
      matched: open.length,
      listed: page.length,
      ended,
      failed,
    });
    return {
      run,
      dryRun,
      matched: open.length,
      games,
      ended,
      failed,
      nextAfter: open.length > page.length ? page.at(-1)! : null,
    };
  }

  #row(gameId: string): GameRow {
    const row = this.#options.db.prepare(
      `SELECT id, rules_version, geo_engine_version, content_version,
              seed_commitment, seed, started_at, ended_at
         FROM games WHERE id = ?`,
    ).get(gameId) as GameRow | undefined;
    if (row === undefined) throw new AdminGameError("admin.game_not_found");
    return row;
  }

  #audit(
    adminId: string,
    kind: string,
    details: Record<string, string | number | boolean>,
  ): void {
    adminAudit(this.#options.db, this.#options.clock.now(), {
      adminId,
      kind,
      details,
    });
  }
}
