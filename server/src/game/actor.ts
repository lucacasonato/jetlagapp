// One actor per game: the single writer of that game's event log (05 §2.3).
//
// A mailbox runs one message at a time, so there are no locks. A message is an
// intent, a clock tick or an outage grace. Each accepted message becomes
// events that are persisted in one transaction (log, per-viewer streams,
// idempotency record, snapshot), then folded into the state, then handed to
// subscribers. The actor arms one timer for the earliest deadline.
import type { DatabaseSync } from "node:sqlite";
import type { Clock } from "@jetlag/time";
import {
  type Deadline,
  type DomainEvent,
  earliestDeadline,
  type EventActor,
  type Id,
  type Intent,
  NO_REVEALS,
  type ProjectedEvent,
  type Rejection,
  step,
  type Viewer,
} from "@jetlag/rules";
import type {
  EventStore,
  Json,
  NewEvent,
  StoredEvent,
} from "../db/event-store.ts";
import { durationToDb, instantFromDb, instantToDb } from "../db/time.ts";
import { transaction } from "../db/transaction.ts";
import type { Logger } from "../log.ts";
import { recordTimerLateness } from "../metrics.ts";
import { GAME_MEDIA_RETENTION, MediaStore } from "../media/store.ts";
import { decodeJson, encodeJson } from "./codec.ts";
import type { GameDefinition } from "./definition.ts";
import type { OutageWindow } from "./heartbeat.ts";
import type { Cancel, Scheduler } from "./scheduler.ts";

export interface IntentRequest<I> {
  intent: I;
  /** The account behind the intent. `null` for the system. */
  userId: string | null;
  /** The membership that sent it (05 §2.3 step 1, checked by the policy layer). */
  actor: EventActor;
  /** Server receipt time. Defaults to the clock at the moment of `submit`. */
  receivedAt?: Temporal.Instant;
}

/**
 * `receivedAt` is the receipt time the intent was judged at, to the
 * millisecond. A replay carries the first one, not the retry's.
 */
export type SubmitResult =
  | {
    ok: true;
    seqs: number[];
    replayed: boolean;
    receivedAt: Temporal.Instant;
  }
  | {
    ok: false;
    error: Rejection;
    replayed: boolean;
    receivedAt: Temporal.Instant;
  };

/** One projected event written to one viewer stream. */
export interface StreamEntry {
  /** The class, or `user_private:<membership>`. */
  stream: string;
  /** Dense per stream, from 1. */
  seq: number;
  /** The `game_events` seq it came from. */
  sourceSeq: number;
  event: ProjectedEvent;
}

/** What one committed message produced. Sent to subscribers after the commit. */
export interface Commit<E extends DomainEvent> {
  events: readonly E[];
  streams: readonly StreamEntry[];
}

export type CommitListener<E extends DomainEvent> = (
  commit: Commit<E>,
) => void;

export interface ActorDeps<S, I extends Intent, E extends DomainEvent> {
  db: DatabaseSync;
  store: EventStore;
  clock: Clock;
  scheduler: Scheduler;
  definition: GameDefinition<S, I, E>;
  logger?: Logger;
}

export class GameActorError extends Error {
  readonly code: "game.actor_stopped" | "game.unsupported_event_version";
  constructor(code: GameActorError["code"], message: string) {
    super(message);
    this.name = "GameActorError";
    this.code = code;
  }
}

/** Stored next to the payload, so replay needs nothing but the log. */
interface Envelope {
  actor: EventActor;
  visibility: string;
  runId?: string;
  publicRedaction?: unknown;
  payload: unknown;
}

const cmp = Temporal.Instant.compare;
const deadlineKey = (d: Deadline) => `${d.kind}|${instantToDb(d.at)}`;
/** Safety stop: one deadline firing this often in one drain means a machine bug. */
const MAX_FIRES_PER_DEADLINE = 100;
/** Safety stop: system follow-ups after one step. */
const MAX_FOLLOW_UPS = 8;

export function streamKey(viewer: Viewer): string {
  return viewer.class === "user_private"
    ? `user_private:${viewer.membership}`
    : viewer.class;
}

export class GameActor<S, I extends Intent, E extends DomainEvent> {
  readonly gameId: string;
  readonly #deps: ActorDeps<S, I, E>;
  readonly #listeners = new Set<CommitListener<E>>();
  readonly #streamSeq = new Map<string, number>();
  /** Deadlines that fired without any effect. Cleared by the next commit. */
  readonly #idle = new Set<string>();
  #state: S;
  #lastSeq: number;
  #queue: Promise<unknown> = Promise.resolve();
  #cancelTimer: Cancel | undefined;
  #stopped = false;

  private constructor(
    deps: ActorDeps<S, I, E>,
    gameId: string,
    state: S,
    lastSeq: number,
  ) {
    this.#deps = deps;
    this.gameId = gameId;
    this.#state = state;
    this.#lastSeq = lastSeq;
  }

  /**
   * Loads a game: the latest usable snapshot, then the events after it. Does
   * not arm timers; call `start()`.
   */
  static load<S, I extends Intent, E extends DomainEvent>(
    deps: ActorDeps<S, I, E>,
    gameId: string,
  ): GameActor<S, I, E> {
    const { store, definition, logger } = deps;
    store.discardStaleSnapshots(gameId, definition.stateSchemaVersion);
    let { snapshot, events } = store.load(
      gameId,
      definition.stateSchemaVersion,
    );
    let state: S | undefined;
    if (snapshot !== undefined) {
      try {
        state = decodeJson(snapshot.state) as S;
      } catch (error) {
        logger?.warn("game.snapshot_unusable", {
          gameId,
          seq: snapshot.seq,
          errorName: error instanceof Error ? error.name : "unknown",
        });
        snapshot = undefined;
        events = store.read(gameId);
      }
    }
    state ??= definition.initialState(gameId);
    const corrections = definition.corrections;
    if (
      corrections !== undefined &&
      events.some((e) => corrections.triggers(toDomain(deps, e)))
    ) {
      // A correction changes what came before it, so the whole log is folded.
      state = corrections.refold(
        definition.initialState(gameId),
        store.read(gameId).map((e) => toDomain(deps, e)),
      );
    } else {
      for (const stored of events) {
        state = definition.machine.evolve(state, toDomain(deps, stored));
      }
    }
    const actor = new GameActor(deps, gameId, state, store.lastSeq(gameId));
    logger?.info("game.loaded", {
      gameId,
      seq: actor.#lastSeq,
      snapshotSeq: snapshot?.seq ?? 0,
      replayed: events.length,
    });
    return actor;
  }

  get state(): S {
    return this.#state;
  }

  get lastSeq(): number {
    return this.#lastSeq;
  }

  /** Every pending deadline, earliest first. This is what the timer is armed from. */
  deadlines(): Deadline[] {
    return [...this.#deps.definition.machine.nextDeadlines(this.#state)].sort(
      (a, b) => cmp(a.at, b.at) || a.kind.localeCompare(b.kind),
    );
  }

  /** Called after each commit, outside the transaction. */
  subscribe(listener: CommitListener<E>): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Fires deadlines that are already due, then arms the timer. */
  start(): Promise<void> {
    return this.#enqueue(() => this.#drainDue());
  }

  /** Runs an intent. A repeated `intentId` from the same user returns the first result. */
  submit(request: IntentRequest<I>): Promise<SubmitResult> {
    const receivedAt = request.receivedAt ?? this.#deps.clock.now();
    return this.#enqueue(() => this.#handle(request, receivedAt));
  }

  /**
   * Extends player-obligation deadlines for downtime (05 §2.3). Does nothing
   * if the definition has no grace intent. Returns the events appended.
   */
  async applyOutageGrace(window: OutageWindow): Promise<number> {
    const make = this.#deps.definition.outageGraceIntent;
    if (make === undefined) return 0;
    const before = this.#lastSeq;
    await this.submit({
      intent: make(window),
      userId: null,
      actor: "system",
      receivedAt: window.to,
    });
    const appended = this.#lastSeq - before;
    if (appended > 0) {
      this.#deps.logger?.info("game.outage_grace", {
        gameId: this.gameId,
        window: durationToDb(window.length),
        events: appended,
      });
    }
    return appended;
  }

  /** Cancels the timer and waits for the message in progress. */
  async stop(): Promise<void> {
    this.#stopped = true;
    this.#cancelTimer?.();
    this.#cancelTimer = undefined;
    await this.#queue;
  }

  #enqueue<T>(fn: () => T | Promise<T>): Promise<T> {
    if (this.#stopped) {
      return Promise.reject(
        new GameActorError(
          "game.actor_stopped",
          `Actor ${this.gameId} stopped`,
        ),
      );
    }
    const run = this.#queue.then(fn);
    this.#queue = run.catch(() => {});
    return run;
  }

  // -- intents ---------------------------------------------------------------

  #handle(
    request: IntentRequest<I>,
    receivedAt: Temporal.Instant,
  ): SubmitResult {
    const { db, definition } = this.#deps;
    const user = request.userId ?? "system";
    const id = request.intent.intentId;

    const prior = db.prepare(
      `SELECT result_json, received_at FROM intent_results
       WHERE game_id = ? AND user_id = ? AND request_id = ?`,
    ).get(this.gameId, user, id) as
      | { result_json: string; received_at: string }
      | undefined;
    if (prior !== undefined) {
      return {
        ...(JSON.parse(prior.result_json) as SubmitResult),
        replayed: true,
        receivedAt: instantFromDb(prior.received_at),
      };
    }
    // As stored, so a replay returns the same value.
    const at = instantFromDb(instantToDb(receivedAt));

    const result = step(
      definition.machine,
      this.#state,
      request.intent,
      { now: receivedAt, actor: request.actor },
      { gameId: this.gameId as Id<"Game">, nextSeq: this.#lastSeq + 1 },
    );
    const record = (outcome: object) => {
      db.prepare(
        `INSERT INTO intent_results (game_id, user_id, request_id, result_json, received_at)
         VALUES (?, ?, ?, ?, ?)`,
      ).run(
        this.gameId,
        user,
        id,
        JSON.stringify(outcome),
        instantToDb(receivedAt),
      );
    };

    if (!result.ok) {
      record({ ok: false, error: encodeJson(result.error) });
      return {
        ok: false,
        error: result.error,
        replayed: false,
        receivedAt: at,
      };
    }
    const seqs = result.events.map((e) => e.seq);
    if (result.events.length === 0) {
      record({ ok: true, seqs });
      return { ok: true, seqs, replayed: false, receivedAt: at };
    }
    const settled = this.#settle(result.events, result.state, receivedAt);
    this.#commit(settled.events, settled.state, {
      receivedAt,
      userId: request.userId,
    }, () => record({ ok: true, seqs }));
    this.#arm();
    return { ok: true, seqs, replayed: false, receivedAt: at };
  }

  /**
   * What the server does on top of a step: re-folds after a correction and
   * rescores, then sends the system intents it owes (a run in settlement is
   * scored). Everything is written with the step in one transaction.
   */
  #settle(
    events: readonly E[],
    state: S,
    now: Temporal.Instant,
  ): { events: readonly E[]; state: S } {
    const { definition } = this.#deps;
    let all = events;
    let next = state;
    const corrections = definition.corrections;
    if (corrections !== undefined && all.some((e) => corrections.triggers(e))) {
      next = corrections.refold(definition.initialState(this.gameId), [
        ...this.#log(),
        ...all,
      ]);
      const rescored = this.#system(next, corrections.rescore(), now, all);
      if (rescored !== null) {
        all = [...all, ...rescored.events];
        next = rescored.state;
      }
    }
    for (let i = 0; i < MAX_FOLLOW_UPS; i++) {
      const intent = definition.followUp?.(next);
      if (intent === undefined) break;
      const done = this.#system(next, intent, now, all);
      if (done === null || done.events.length === 0) break;
      all = [...all, ...done.events];
      next = done.state;
    }
    return { events: all, state: next };
  }

  /** A system step on `state`, after `pending` events. `null` if the machine refuses it. */
  #system(
    state: S,
    intent: I,
    now: Temporal.Instant,
    pending: readonly E[],
  ): { events: readonly E[]; state: S } | null {
    const result = step(
      this.#deps.definition.machine,
      state,
      intent,
      { now, actor: "system" },
      {
        gameId: this.gameId as Id<"Game">,
        nextSeq: (pending.at(-1)?.seq ?? this.#lastSeq) + 1,
      },
    );
    return result.ok ? result : null;
  }

  /** The stored events of the game, oldest first. */
  #log(): E[] {
    return this.#deps.store.read(this.gameId).map((e) =>
      eventOf(this.#deps.definition, e)
    );
  }

  // -- persistence -----------------------------------------------------------

  #commit(
    events: readonly E[],
    next: S,
    meta: { receivedAt?: Temporal.Instant; userId?: string | null },
    inTransaction?: () => void,
  ): void {
    const { db, store, definition } = this.#deps;
    const wasFinished = definition.finished?.(this.#state) ?? false;
    const isFinished = definition.finished?.(next) ?? false;
    const pendingStreamSeq = new Map<string, number>();
    const streams: StreamEntry[] = [];

    transaction(db, () => {
      store.append(
        this.gameId,
        events.map((e) => toNew(this.#deps, e, meta)),
        { expectedLastSeq: this.#lastSeq },
      );
      this.#writeStreams(events, next, pendingStreamSeq, streams);
      inTransaction?.();
      if (!wasFinished && isFinished) {
        const endedAt = events.at(-1)!.at;
        db.prepare(
          "UPDATE games SET ended_at = ? WHERE id = ? AND ended_at IS NULL",
        ).run(instantToDb(endedAt), this.gameId);
        // The game's files are deleted 30 days after it ended (05 §13).
        new MediaStore(db).setDeleteAfterForGame(
          this.gameId,
          endedAt.add(GAME_MEDIA_RETENTION),
        );
        // The game is the room (same id): a finished game archives it.
        db.prepare(
          "UPDATE rooms SET status = 'archived' WHERE id = ? AND status = 'started'",
        ).run(this.gameId);
      }
      if (store.needsSnapshot(this.gameId)) {
        store.saveSnapshot({
          gameId: this.gameId,
          seq: events.at(-1)!.seq,
          schemaVersion: definition.stateSchemaVersion,
          state: encodeJson(next),
        });
      }
    });

    this.#state = next;
    this.#lastSeq = events.at(-1)!.seq;
    for (const [key, seq] of pendingStreamSeq) this.#streamSeq.set(key, seq);
    this.#idle.clear();
    for (const listener of this.#listeners) {
      try {
        listener({ events, streams });
      } catch {
        // A broken subscriber must not stop the game.
      }
    }
  }

  #writeStreams(
    events: readonly E[],
    next: S,
    pending: Map<string, number>,
    out: StreamEntry[],
  ): void {
    const { db, definition } = this.#deps;
    const reveal = definition.revealState?.(next) ?? NO_REVEALS;
    const insert = db.prepare(
      `INSERT INTO game_stream_events (game_id, viewer_class, seq, source_seq, type, payload_json)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );
    const lastOf = (stream: string): number => {
      const known = pending.get(stream) ?? this.#streamSeq.get(stream);
      if (known !== undefined) return known;
      return (db.prepare(
        `SELECT COALESCE(MAX(seq), 0) AS seq FROM game_stream_events
         WHERE game_id = ? AND viewer_class = ?`,
      ).get(this.gameId, stream) as { seq: number }).seq;
    };
    for (const event of events) {
      for (const viewer of definition.viewers(next)) {
        const projected = definition.visibility.project(event, viewer, reveal);
        if (projected === null) continue;
        const stream = streamKey(viewer);
        const seq = lastOf(stream) + 1;
        pending.set(stream, seq);
        const { seq: _, gameId: __, type, ...rest } = projected;
        insert.run(
          this.gameId,
          stream,
          seq,
          event.seq,
          type,
          JSON.stringify(encodeJson(rest)),
        );
        out.push({ stream, seq, sourceSeq: event.seq, event: projected });
      }
    }
  }

  // -- timers ----------------------------------------------------------------

  #nextDeadline(): Deadline | undefined {
    return earliestDeadline(
      this.#deps.definition.machine.nextDeadlines(this.#state).filter((d) =>
        !this.#idle.has(deadlineKey(d))
      ),
    );
  }

  /** Arms one timer for the earliest deadline (05 §2.6.5). */
  #arm(): void {
    this.#cancelTimer?.();
    this.#cancelTimer = undefined;
    if (this.#stopped) return;
    const next = this.#nextDeadline();
    if (next === undefined) return;
    this.#cancelTimer = this.#deps.scheduler.at(next.at, () => {
      if (this.#stopped) return;
      return this.#enqueue(() => this.#drainDue()).catch(() => {});
    });
  }

  /**
   * Fires every deadline that is due, earliest first, each as a `ClockTick`
   * with its scheduled time as the event time, then re-arms. The same path
   * serves the timer and boot, where deadlines may be long overdue.
   */
  #drainDue(): void {
    const fires = new Map<string, number>();
    for (;;) {
      const next = this.#nextDeadline();
      if (next === undefined) break;
      const now = this.#deps.clock.now();
      if (cmp(next.at, now) > 0) break;
      const key = deadlineKey(next);
      const count = (fires.get(key) ?? 0) + 1;
      fires.set(key, count);
      if (count > MAX_FIRES_PER_DEADLINE) {
        this.#idle.add(key);
        continue;
      }
      this.#fire(next, now);
    }
    this.#arm();
  }

  #fire(deadline: Deadline, now: Temporal.Instant): void {
    const { definition, logger } = this.#deps;
    const key = deadlineKey(deadline);
    try {
      const result = step(
        definition.machine,
        this.#state,
        { type: "ClockTick", at: deadline.at },
        { now: deadline.at, actor: "timer" },
        { gameId: this.gameId as Id<"Game">, nextSeq: this.#lastSeq + 1 },
      );
      if (!result.ok || result.events.length === 0) {
        this.#idle.add(key);
        return;
      }
      const settled = this.#settle(result.events, result.state, deadline.at);
      this.#commit(settled.events, settled.state, {});
      recordTimerLateness(
        deadline.kind,
        deadline.at.until(now).total("seconds"),
      );
      logger?.debug("game.tick", {
        gameId: this.gameId,
        kind: deadline.kind,
        events: result.events.length,
        lateness: durationToDb(deadline.at.until(now)),
      });
    } catch (error) {
      this.#idle.add(key);
      logger?.error("game.tick_failed", {
        gameId: this.gameId,
        kind: deadline.kind,
        errorName: error instanceof Error ? error.name : "unknown",
      });
    }
  }
}

// -- event <-> store ---------------------------------------------------------

function toNew<S, I extends Intent, E extends DomainEvent>(
  deps: ActorDeps<S, I, E>,
  event: E,
  meta: { receivedAt?: Temporal.Instant; userId?: string | null },
): NewEvent {
  const envelope: Envelope = {
    actor: event.actor,
    visibility: event.visibility,
    ...(event.runId === undefined ? {} : { runId: event.runId }),
    ...(event.publicRedaction === undefined
      ? {}
      : { publicRedaction: event.publicRedaction }),
    payload: event.payload,
  };
  return {
    type: event.type,
    schemaVersion: deps.definition.eventSchemaVersion,
    at: event.at,
    ...(meta.receivedAt === undefined ? {} : { receivedAt: meta.receivedAt }),
    ...(meta.userId == null ? {} : { actorUserId: meta.userId }),
    ...(event.intentId === undefined ? {} : { requestId: event.intentId }),
    payload: encodeJson(envelope) as Json,
  };
}

function toDomain<S, I extends Intent, E extends DomainEvent>(
  deps: Pick<ActorDeps<S, I, E>, "definition">,
  stored: StoredEvent,
): E {
  return eventOf(deps.definition, stored);
}

/** A stored event as the machine sees it. Throws on an unknown payload version. */
export function eventOf<S, I extends Intent, E extends DomainEvent>(
  definition: Pick<GameDefinition<S, I, E>, "eventSchemaVersion">,
  stored: StoredEvent,
): E {
  if (stored.schemaVersion !== definition.eventSchemaVersion) {
    throw new GameActorError(
      "game.unsupported_event_version",
      `Event ${stored.gameId}#${stored.seq} has schema version ${stored.schemaVersion}`,
    );
  }
  const envelope = decodeJson(stored.payload) as Envelope;
  return {
    seq: stored.seq,
    gameId: stored.gameId,
    ...(envelope.runId === undefined ? {} : { runId: envelope.runId }),
    type: stored.type,
    at: stored.at,
    actor: envelope.actor,
    payload: envelope.payload,
    ...(stored.requestId === undefined ? {} : { intentId: stored.requestId }),
    visibility: envelope.visibility,
    ...(envelope.publicRedaction === undefined
      ? {}
      : { publicRedaction: envelope.publicRedaction }),
  } as unknown as E;
}
