// A small runner for the SQLite job queue (05 §2.3): the `jobs` table.
//
// A runner only claims the kinds it has a handler for, so several runners can
// share the table. A job runs under a lease. If the handler throws, the job
// comes back after a backoff, up to `MAX_BACKOFF`. A job that succeeds is
// deleted: payloads may hold personal data and must not outlive the work.
//
// TODO(SRV-07b): the media worker is a separate service with its own claim
// loop for `media.process`. When both exist they should share this runner (the
// `JobHandler` interface is all a kind needs) or at least the claim query, so
// a kind is never claimed by two loops.
import type { DatabaseSync } from "node:sqlite";
import type { Clock } from "@jetlag/time";
import { instantToDb } from "../db/time.ts";
import { transaction } from "../db/transaction.ts";
import type { Logger } from "../log.ts";

export interface Job {
  id: string;
  kind: string;
  payload: unknown;
  /** 1 for the first run. */
  attempt: number;
}

export type JobHandler = (job: Job) => Promise<void>;

export interface JobRunnerOptions {
  db: DatabaseSync;
  clock: Clock;
  logger?: Logger;
  /** A claimed job is not given to anyone else for this long. */
  lease?: Temporal.Duration;
  /** How often `start()` looks for due jobs. */
  pollInterval?: Temporal.Duration;
}

const MAX_BACKOFF = Temporal.Duration.from({ hours: 1 });
const FIRST_BACKOFF = Temporal.Duration.from({ seconds: 30 });

interface JobRow {
  id: string;
  kind: string;
  payload: string;
  attempts: number;
}

/**
 * Queues a job. Call it inside the transaction that makes the job necessary,
 * so both happen or neither does.
 */
export function enqueueJob(
  db: DatabaseSync,
  job: { kind: string; payload: unknown; runAt: Temporal.Instant },
): string {
  const id = `job_${crypto.randomUUID()}`;
  db.prepare(
    "INSERT INTO jobs (id, kind, payload, run_at) VALUES (?, ?, ?, ?)",
  ).run(id, job.kind, JSON.stringify(job.payload), instantToDb(job.runAt));
  return id;
}

export class JobRunner {
  readonly #db: DatabaseSync;
  readonly #clock: Clock;
  readonly #logger: Logger | undefined;
  readonly #lease: Temporal.Duration;
  readonly #poll: Temporal.Duration;
  readonly #handlers = new Map<string, JobHandler>();
  #timer: ReturnType<typeof setInterval> | undefined;
  #running: Promise<number> | undefined;

  constructor(options: JobRunnerOptions) {
    this.#db = options.db;
    this.#clock = options.clock;
    this.#logger = options.logger;
    this.#lease = options.lease ?? Temporal.Duration.from({ minutes: 10 });
    this.#poll = options.pollInterval ?? Temporal.Duration.from({ seconds: 5 });
  }

  /** Handles jobs of `kind`. One handler per kind. */
  handle(kind: string, handler: JobHandler): void {
    if (this.#handlers.has(kind)) throw new Error(`job kind ${kind} is taken`);
    this.#handlers.set(kind, handler);
  }

  /** Queues a job outside any transaction. */
  enqueue(
    kind: string,
    payload: unknown,
    runAt?: Temporal.Instant,
  ): string {
    return enqueueJob(this.#db, {
      kind,
      payload,
      runAt: runAt ?? this.#clock.now(),
    });
  }

  /** Looks for due jobs now and then until `stop()`. */
  start(): void {
    if (this.#timer !== undefined) return;
    const tick = () => {
      this.runDue().catch(() => {
        // `runDue` records handler failures. This is the database failing.
        this.#logger?.error("job.runner_failed", {
          errorName: "DatabaseError",
        });
      });
    };
    const timer = setInterval(
      tick,
      this.#poll.total({ unit: "milliseconds" }),
    );
    Deno.unrefTimer(timer as unknown as number);
    this.#timer = timer;
    tick();
  }

  /** Stops polling and waits for the job that is running. */
  async stop(): Promise<void> {
    if (this.#timer !== undefined) clearInterval(this.#timer);
    this.#timer = undefined;
    await this.#running?.catch(() => {});
  }

  /**
   * Runs the jobs that are due, one after the other, until none is left. A
   * second call while one runs waits for it. Returns how many jobs ran.
   */
  runDue(): Promise<number> {
    this.#running ??= this.#drain().finally(() => {
      this.#running = undefined;
    });
    return this.#running;
  }

  async #drain(): Promise<number> {
    let ran = 0;
    for (let job = this.#claim(); job !== null; job = this.#claim()) {
      ran++;
      await this.#run(job);
    }
    return ran;
  }

  #claim(): Job | null {
    const kinds = [...this.#handlers.keys()];
    if (kinds.length === 0) return null;
    const now = this.#clock.now();
    return transaction(this.#db, () => {
      const row = this.#db.prepare(
        `SELECT id, kind, payload, attempts FROM jobs
         WHERE run_at <= ? AND (lease_until IS NULL OR lease_until <= ?)
           AND kind IN (${kinds.map(() => "?").join(", ")})
         ORDER BY run_at, id LIMIT 1`,
      ).get(instantToDb(now), instantToDb(now), ...kinds) as
        | JobRow
        | undefined;
      if (row === undefined) return null;
      this.#db.prepare(
        "UPDATE jobs SET attempts = attempts + 1, lease_until = ? WHERE id = ?",
      ).run(instantToDb(now.add(this.#lease)), row.id);
      return {
        id: row.id,
        kind: row.kind,
        payload: JSON.parse(row.payload) as unknown,
        attempt: row.attempts + 1,
      };
    });
  }

  async #run(job: Job): Promise<void> {
    try {
      await this.#handlers.get(job.kind)!(job);
      this.#db.prepare("DELETE FROM jobs WHERE id = ?").run(job.id);
    } catch (error) {
      const name = error instanceof Error ? error.name : "Error";
      const code = (error as { code?: unknown } | null)?.code;
      // Only names and codes: messages may quote personal data.
      const summary = typeof code === "string" ? `${name}: ${code}` : name;
      let backoff = FIRST_BACKOFF;
      for (let i = 1; i < job.attempt; i++) {
        backoff = backoff.add(backoff);
        if (Temporal.Duration.compare(backoff, MAX_BACKOFF) > 0) {
          backoff = MAX_BACKOFF;
          break;
        }
      }
      this.#db.prepare(
        "UPDATE jobs SET lease_until = NULL, last_error = ?, run_at = ? WHERE id = ?",
      ).run(
        summary,
        instantToDb(this.#clock.now().add(backoff)),
        job.id,
      );
      this.#logger?.warn("job.failed", {
        kind: job.kind,
        attempt: job.attempt,
        errorName: name,
      });
    }
  }
}
