// `game_annotations` (migration 0021). Every applied write takes the next
// `rev` of the game, so a client that holds the highest `rev` it saw can ask
// for what changed since.
import type { DatabaseSync, StatementSync } from "node:sqlite";
import type { AnnotationShape } from "@jetlag/api";
import { instantFromDb, instantToDb } from "../db/time.ts";

export interface StoredAnnotation {
  gameId: string;
  id: string;
  runId: string;
  kind: AnnotationShape["kind"];
  shape: AnnotationShape | null;
  createdBy: string;
  createdAt: Temporal.Instant;
  updatedBy: string;
  editedAt: Temporal.Instant;
  deletedAt: Temporal.Instant | null;
  rev: number;
}

interface Row {
  game_id: string;
  id: string;
  run_id: string;
  kind: string;
  shape_json: string | null;
  created_by: string;
  created_at: string;
  updated_by: string;
  edited_at: string;
  deleted_at: string | null;
  rev: number;
}

const COLUMNS =
  "game_id, id, run_id, kind, shape_json, created_by, created_at, updated_by, edited_at, deleted_at, rev";

function fromRow(row: Row): StoredAnnotation {
  return {
    gameId: row.game_id,
    id: row.id,
    runId: row.run_id,
    kind: row.kind as AnnotationShape["kind"],
    shape: row.shape_json === null
      ? null
      : JSON.parse(row.shape_json) as AnnotationShape,
    createdBy: row.created_by,
    createdAt: instantFromDb(row.created_at),
    updatedBy: row.updated_by,
    editedAt: instantFromDb(row.edited_at),
    deletedAt: row.deleted_at === null ? null : instantFromDb(row.deleted_at),
    rev: row.rev,
  };
}

export class AnnotationStore {
  readonly #get: StatementSync;
  readonly #head: StatementSync;
  readonly #live: StatementSync;
  readonly #changes: StatementSync;
  readonly #count: StatementSync;
  readonly #insert: StatementSync;
  readonly #update: StatementSync;

  constructor(db: DatabaseSync) {
    this.#get = db.prepare(
      `SELECT ${COLUMNS} FROM game_annotations WHERE game_id = ? AND id = ?`,
    );
    this.#head = db.prepare(
      "SELECT COALESCE(MAX(rev), 0) AS rev FROM game_annotations WHERE game_id = ?",
    );
    this.#live = db.prepare(
      `SELECT ${COLUMNS} FROM game_annotations
       WHERE game_id = ? AND run_id = ? AND deleted_at IS NULL
       ORDER BY rev`,
    );
    this.#changes = db.prepare(
      `SELECT ${COLUMNS} FROM game_annotations
       WHERE game_id = ? AND run_id = ? AND rev > ?
       ORDER BY rev`,
    );
    this.#count = db.prepare(
      `SELECT COUNT(*) AS n FROM game_annotations
       WHERE game_id = ? AND run_id = ? AND deleted_at IS NULL`,
    );
    this.#insert = db.prepare(
      `INSERT INTO game_annotations (${COLUMNS})
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
    );
    this.#update = db.prepare(
      `UPDATE game_annotations
       SET kind = ?, shape_json = ?, updated_by = ?, edited_at = ?,
           deleted_at = ?, rev = ?
       WHERE game_id = ? AND id = ?`,
    );
  }

  get(gameId: string, id: string): StoredAnnotation | undefined {
    const row = this.#get.get(gameId, id) as Row | undefined;
    return row === undefined ? undefined : fromRow(row);
  }

  /** The highest `rev` of the game, 0 when it has none. */
  head(gameId: string): number {
    return (this.#head.get(gameId) as { rev: number }).rev;
  }

  /** The run's annotations that are not deleted, in `rev` order. */
  live(gameId: string, runId: string): StoredAnnotation[] {
    return (this.#live.all(gameId, runId) as unknown as Row[]).map(fromRow);
  }

  /** Every annotation of the run written after `rev`, tombstones included. */
  changes(gameId: string, runId: string, rev: number): StoredAnnotation[] {
    return (this.#changes.all(gameId, runId, rev) as unknown as Row[]).map(
      fromRow,
    );
  }

  liveCount(gameId: string, runId: string): number {
    return (this.#count.get(gameId, runId) as { n: number }).n;
  }

  /** Inserts with the next `rev`. The caller runs it without awaiting in between. */
  insert(
    a: Omit<StoredAnnotation, "rev" | "deletedAt" | "kind"> & {
      shape: AnnotationShape;
    },
  ): StoredAnnotation {
    const rev = this.head(a.gameId) + 1;
    this.#insert.run(
      a.gameId,
      a.id,
      a.runId,
      a.shape.kind,
      JSON.stringify(a.shape),
      a.createdBy,
      instantToDb(a.createdAt),
      a.updatedBy,
      instantToDb(a.editedAt),
      rev,
    );
    return this.get(a.gameId, a.id)!;
  }

  /** Writes the new shape (or the tombstone) with the next `rev`. */
  write(
    current: StoredAnnotation,
    change: {
      shape: AnnotationShape | null;
      updatedBy: string;
      editedAt: Temporal.Instant;
      deletedAt: Temporal.Instant | null;
    },
  ): StoredAnnotation {
    const rev = this.head(current.gameId) + 1;
    this.#update.run(
      change.shape?.kind ?? current.kind,
      change.shape === null ? null : JSON.stringify(change.shape),
      change.updatedBy,
      instantToDb(change.editedAt),
      change.deletedAt === null ? null : instantToDb(change.deletedAt),
      rev,
      current.gameId,
      current.id,
    );
    return this.get(current.gameId, current.id)!;
  }
}
