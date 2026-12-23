// The actor registry and the boot sequence (05 §2.3 "Boot/recovery", §10.4).
//
// Boot: recompute scheduled instants, load every game that has not ended
// (snapshot plus replay), extend player-obligation deadlines by the downtime,
// fire what is overdue with its scheduled time, arm the timers, and start the
// heartbeat. `start()` resolves when that is done, so the server only
// reports ready afterwards.
import type { DomainEvent, Intent } from "@jetlag/rules";
import type { Clock } from "@jetlag/time";
import { EventStore } from "../db/event-store.ts";
import type { Storage } from "../db/open.ts";
import { recomputeScheduledInstants } from "../db/schedule.ts";
import { durationToDb } from "../db/time.ts";
import type { Logger } from "../log.ts";
import { GameActor } from "./actor.ts";
import type { ActorDeps } from "./actor.ts";
import type { GameDefinition } from "./definition.ts";
import { Heartbeat, type OutageWindow } from "./heartbeat.ts";
import type { Scheduler } from "./scheduler.ts";

export interface RuntimeOptions<S, I extends Intent, E extends DomainEvent> {
  storage: Pick<Storage, "main" | "ephemeral">;
  clock: Clock;
  scheduler: Scheduler;
  definition: GameDefinition<S, I, E>;
  logger?: Logger;
  /** Events between snapshots. Defaults to 200. */
  snapshotInterval?: number;
  heartbeatInterval?: Temporal.Duration;
}

export interface BootReport {
  games: number;
  /** The downtime that was applied, if there was any. */
  outage?: Temporal.Duration;
  /** The same downtime as a window: last heartbeat to boot. */
  window?: OutageWindow;
}

export class GameRuntime<S, I extends Intent, E extends DomainEvent> {
  readonly #options: RuntimeOptions<S, I, E>;
  readonly #deps: ActorDeps<S, I, E>;
  readonly #actors = new Map<string, GameActor<S, I, E>>();
  readonly #heartbeat: Heartbeat;
  #started = false;

  constructor(options: RuntimeOptions<S, I, E>) {
    this.#options = options;
    this.#deps = {
      db: options.storage.main,
      store: new EventStore(
        options.storage.main,
        options.snapshotInterval === undefined
          ? {}
          : { snapshotInterval: options.snapshotInterval },
      ),
      clock: options.clock,
      scheduler: options.scheduler,
      definition: options.definition,
      ...(options.logger === undefined ? {} : { logger: options.logger }),
    };
    this.#heartbeat = new Heartbeat(
      options.storage.ephemeral,
      options.clock,
      options.scheduler,
      options.heartbeatInterval,
    );
  }

  async start(): Promise<BootReport> {
    if (this.#started) throw new Error("runtime already started");
    this.#started = true;
    const { storage, clock, logger } = this.#options;
    recomputeScheduledInstants(storage.main);

    const boot = clock.now();
    const window = this.#heartbeat.outageWindow(boot);
    const ids = (storage.main.prepare(
      "SELECT id FROM games WHERE ended_at IS NULL ORDER BY id",
    ).all() as { id: string }[]).map((r) => r.id);
    for (const id of ids) {
      this.#actors.set(id, GameActor.load(this.#deps, id));
    }
    for (const actor of this.#actors.values()) {
      if (window !== undefined) await actor.applyOutageGrace(window);
      await actor.start();
    }
    // After the grace events are written. A crash before this line repeats the
    // grace on the next boot, which extends a little too much, never too little.
    this.#heartbeat.start();

    const report: BootReport = {
      games: ids.length,
      ...(window === undefined ? {} : { outage: window.length, window }),
    };
    logger?.info("game.boot", {
      games: report.games,
      outageWindow: window === undefined
        ? undefined
        : durationToDb(window.length),
    });
    return report;
  }

  /** The actor for a game, loaded on first use. `undefined` if there is no such game. */
  async actor(gameId: string): Promise<GameActor<S, I, E> | undefined> {
    const known = this.#actors.get(gameId);
    if (known !== undefined) return known;
    const row = this.#options.storage.main.prepare(
      "SELECT 1 AS found FROM games WHERE id = ?",
    ).get(gameId);
    if (row === undefined) return undefined;
    const actor = GameActor.load(this.#deps, gameId);
    this.#actors.set(gameId, actor);
    // Later callers get the actor at once; their messages queue behind this.
    await actor.start();
    return actor;
  }

  /** Loaded actors. */
  get loaded(): ReadonlyMap<string, GameActor<S, I, E>> {
    return this.#actors;
  }

  /** Stops every actor and writes a last heartbeat. Idempotent. */
  async stop(): Promise<void> {
    this.#heartbeat.stop();
    await Promise.all([...this.#actors.values()].map((a) => a.stop()));
    this.#actors.clear();
  }
}
