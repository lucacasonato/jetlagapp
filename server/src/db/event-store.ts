// Append-only event store with snapshots (05 §2.3, §3.3). It stores and reads
// events and snapshots. It knows nothing about game rules: payloads and state
// are opaque JSON. The game actor (SRV-04) calls it inside the same
// transaction as its other writes (`transaction()`).
import type { DatabaseSync, StatementSync } from "node:sqlite";
import { zstdCompressSync, zstdDecompressSync } from "node:zlib";
import { instantFromDb, instantToDb } from "./time.ts";
import { transaction } from "./transaction.ts";

export type Json =
  | null
  | boolean
  | number
  | string
  | readonly Json[]
  | { readonly [key: string]: Json };

export interface NewEvent {
  type: string;
  /** Version of the payload shape. Old versions are upcast on read by the caller. */
  schemaVersion: number;
  /** Event time. For ticks this is the scheduled time (05 §2.3). */
  at: Temporal.Instant;
  /** Server receipt time of the intent that caused the event. */
  receivedAt?: Temporal.Instant;
  actorUserId?: string;
  requestId?: string;
  payload: Json;
}

export interface StoredEvent extends NewEvent {
  gameId: string;
  /** 1-based and contiguous per game. */
  seq: number;
}

export interface Snapshot {
  gameId: string;
  /** The state after the event with this seq. */
  seq: number;
  schemaVersion: number;
  state: Json;
}

export interface LoadedGame {
  /** Latest usable snapshot, if any. Replay `events` on top of it. */
  snapshot: Snapshot | undefined;
  /** Events after the snapshot (all events when there is none). */
  events: StoredEvent[];
}

export type EventStoreErrorCode =
  | "events.sequence_conflict"
  | "events.snapshot_ahead_of_log";

export class EventStoreError extends Error {
  readonly code: EventStoreErrorCode;

  constructor(code: EventStoreErrorCode, message: string) {
    super(message);
    this.name = "EventStoreError";
    this.code = code;
  }
}

/** A snapshot is written every this many events (05 §2.3). */
export const SNAPSHOT_INTERVAL = 200;

interface EventRow {
  game_id: string;
  seq: number;
  type: string;
  schema_version: number;
  at: string;
  received_at: string | null;
  actor_user_id: string | null;
  request_id: string | null;
  payload_json: string;
}

interface SnapshotRow {
  game_id: string;
  seq: number;
  schema_version: number;
  state_json: Uint8Array;
}

export class EventStore {
  readonly #db: DatabaseSync;
  readonly #snapshotInterval: number;
  readonly #insert: StatementSync;
  readonly #lastSeq: StatementSync;
  readonly #range: StatementSync;
  readonly #insertSnapshot: StatementSync;
  readonly #markSnapshot: StatementSync;
  readonly #latestSnapshot: StatementSync;
  readonly #lastSnapshotSeq: StatementSync;
  readonly #deleteStaleSnapshots: StatementSync;

  constructor(
    db: DatabaseSync,
    options: { snapshotInterval?: number } = {},
  ) {
    this.#db = db;
    this.#snapshotInterval = options.snapshotInterval ?? SNAPSHOT_INTERVAL;
    this.#insert = db.prepare(
      `INSERT INTO game_events (game_id, seq, type, schema_version, at,
         received_at, actor_user_id, request_id, payload_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    this.#lastSeq = db.prepare(
      "SELECT COALESCE(MAX(seq), 0) AS seq FROM game_events WHERE game_id = ?",
    );
    this.#range = db.prepare(
      `SELECT * FROM game_events
       WHERE game_id = ? AND seq > ? AND seq <= ?
       ORDER BY seq LIMIT ?`,
    );
    this.#insertSnapshot = db.prepare(
      `INSERT OR REPLACE INTO game_snapshots (game_id, seq, schema_version, state_json)
       VALUES (?, ?, ?, ?)`,
    );
    this.#markSnapshot = db.prepare(
      "UPDATE games SET last_snapshot_seq = ? WHERE id = ?",
    );
    this.#latestSnapshot = db.prepare(
      `SELECT * FROM game_snapshots
       WHERE game_id = ? AND schema_version = ? AND seq <= ?
       ORDER BY seq DESC LIMIT 1`,
    );
    this.#lastSnapshotSeq = db.prepare(
      "SELECT last_snapshot_seq AS seq FROM games WHERE id = ?",
    );
    this.#deleteStaleSnapshots = db.prepare(
      "DELETE FROM game_snapshots WHERE game_id = ? AND schema_version <> ?",
    );
  }

  /** Sequence number of the last event, 0 for a game without events. */
  lastSeq(gameId: string): number {
    return (this.#lastSeq.get(gameId) as { seq: number }).seq;
  }

  /**
   * Appends events and returns them with their sequence numbers. Pass
   * `expectedLastSeq` to fail with `events.sequence_conflict` if another
   * writer got in first. All events land or none do. Joins the caller's
   * transaction if there is one.
   */
  append(
    gameId: string,
    events: readonly NewEvent[],
    options: { expectedLastSeq?: number } = {},
  ): StoredEvent[] {
    return transaction(this.#db, () => {
      const last = this.lastSeq(gameId);
      if (
        options.expectedLastSeq !== undefined &&
        options.expectedLastSeq !== last
      ) {
        throw new EventStoreError(
          "events.sequence_conflict",
          `Game ${gameId} is at seq ${last}, expected ${options.expectedLastSeq}`,
        );
      }
      return events.map((event, i): StoredEvent => {
        const seq = last + 1 + i;
        this.#insert.run(
          gameId,
          seq,
          event.type,
          event.schemaVersion,
          instantToDb(event.at),
          event.receivedAt === undefined ? null : instantToDb(event.receivedAt),
          event.actorUserId ?? null,
          event.requestId ?? null,
          JSON.stringify(event.payload),
        );
        return { ...event, gameId, seq };
      });
    });
  }

  /** Events with `afterSeq < seq <= toSeq`, in order. */
  read(
    gameId: string,
    options: { afterSeq?: number; toSeq?: number; limit?: number } = {},
  ): StoredEvent[] {
    const rows = this.#range.all(
      gameId,
      options.afterSeq ?? 0,
      options.toSeq ?? Number.MAX_SAFE_INTEGER,
      options.limit ?? -1,
    ) as unknown as EventRow[];
    return rows.map(toEvent);
  }

  /**
   * Stores the state after event `seq`. `schemaVersion` is the version of
   * the state shape; it is not the events' version.
   */
  saveSnapshot(snapshot: Snapshot): void {
    transaction(this.#db, () => {
      const last = this.lastSeq(snapshot.gameId);
      if (snapshot.seq < 1 || snapshot.seq > last) {
        throw new EventStoreError(
          "events.snapshot_ahead_of_log",
          `Snapshot at seq ${snapshot.seq}, but game ${snapshot.gameId} is at seq ${last}`,
        );
      }
      this.#insertSnapshot.run(
        snapshot.gameId,
        snapshot.seq,
        snapshot.schemaVersion,
        zstdCompressSync(
          new TextEncoder().encode(JSON.stringify(snapshot.state)),
        ),
      );
      this.#markSnapshot.run(snapshot.seq, snapshot.gameId);
    });
  }

  /** Latest snapshot written with `schemaVersion`. Other versions are ignored. */
  latestSnapshot(gameId: string, schemaVersion: number): Snapshot | undefined {
    const row = this.#latestSnapshot.get(
      gameId,
      schemaVersion,
      this.lastSeq(gameId),
    ) as SnapshotRow | undefined;
    return row === undefined ? undefined : toSnapshot(row);
  }

  /** Drops snapshots written with another state version (05 §2.3). */
  discardStaleSnapshots(gameId: string, schemaVersion: number): void {
    this.#deleteStaleSnapshots.run(gameId, schemaVersion);
  }

  /** True once `snapshotInterval` events have piled up since the last snapshot. */
  needsSnapshot(gameId: string): boolean {
    const row = this.#lastSnapshotSeq.get(gameId) as
      | { seq: number }
      | undefined;
    return this.lastSeq(gameId) - (row?.seq ?? 0) >= this.#snapshotInterval;
  }

  /** What the actor needs on boot: the latest usable snapshot and the events after it. */
  load(gameId: string, stateSchemaVersion: number): LoadedGame {
    const snapshot = this.latestSnapshot(gameId, stateSchemaVersion);
    return {
      snapshot,
      events: this.read(gameId, { afterSeq: snapshot?.seq ?? 0 }),
    };
  }
}

function toEvent(row: EventRow): StoredEvent {
  const event: StoredEvent = {
    gameId: row.game_id,
    seq: row.seq,
    type: row.type,
    schemaVersion: row.schema_version,
    at: instantFromDb(row.at),
    payload: JSON.parse(row.payload_json) as Json,
  };
  if (row.received_at !== null) {
    event.receivedAt = instantFromDb(row.received_at);
  }
  if (row.actor_user_id !== null) event.actorUserId = row.actor_user_id;
  if (row.request_id !== null) event.requestId = row.request_id;
  return event;
}

function toSnapshot(row: SnapshotRow): Snapshot {
  const json = new TextDecoder().decode(zstdDecompressSync(row.state_json));
  return {
    gameId: row.game_id,
    seq: row.seq,
    schemaVersion: row.schema_version,
    state: JSON.parse(json) as Json,
  };
}
