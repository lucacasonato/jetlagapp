// The `jobs` table (05 §2.3): rows with a due time and a lease. A worker takes
// a lease on the oldest due row, does the work and deletes the row. A worker
// that dies leaves the lease to run out, and the row is taken again.
import type { DatabaseSync } from "node:sqlite";
import { instantToDb } from "../db/mod.ts";

export interface Job<P = unknown> {
  id: string;
  kind: string;
  payload: P;
  /** How many times the job has been taken, this time included. */
  attempts: number;
}

interface Row {
  id: string;
  kind: string;
  payload: string;
  attempts: number;
}

export class JobQueue {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  enqueue(
    kind: string,
    payload: unknown,
    runAt: Temporal.Instant,
  ): string {
    const id = `job_${crypto.randomUUID()}`;
    this.#db.prepare(
      "INSERT INTO jobs (id, kind, payload, run_at) VALUES (?, ?, ?, ?)",
    ).run(id, kind, JSON.stringify(payload), instantToDb(runAt));
    return id;
  }

  /** Leases the oldest due job of one of the kinds, or returns `undefined`. */
  claim(
    kinds: readonly string[],
    now: Temporal.Instant,
    lease: Temporal.Duration,
  ): Job | undefined {
    const at = instantToDb(now);
    const row = this.#db.prepare(
      `UPDATE jobs SET lease_until = ?, attempts = attempts + 1
       WHERE id = (
         SELECT id FROM jobs
         WHERE kind IN (${kinds.map(() => "?").join(", ")})
           AND run_at <= ? AND (lease_until IS NULL OR lease_until <= ?)
         ORDER BY run_at, id LIMIT 1
       )
       RETURNING id, kind, payload, attempts`,
    ).get(instantToDb(now.add(lease)), ...kinds, at, at) as Row | undefined;
    return row === undefined ? undefined : {
      id: row.id,
      kind: row.kind,
      payload: JSON.parse(row.payload),
      attempts: row.attempts,
    };
  }

  /** The job is done. */
  complete(id: string): void {
    this.#db.prepare("DELETE FROM jobs WHERE id = ?").run(id);
  }

  /**
   * Gives the lease back and runs the job again at `runAt`. With
   * `countAttempt: false` the try doesn't count, for a worker that was busy.
   */
  retry(
    id: string,
    runAt: Temporal.Instant,
    error: string,
    options: { countAttempt?: boolean } = {},
  ): void {
    this.#db.prepare(
      `UPDATE jobs
       SET lease_until = NULL, run_at = ?, last_error = ?,
         attempts = attempts - ?
       WHERE id = ?`,
    ).run(
      instantToDb(runAt),
      error,
      options.countAttempt === false ? 1 : 0,
      id,
    );
  }
}
