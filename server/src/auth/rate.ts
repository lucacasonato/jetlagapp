// Sliding-window rate limits kept in SQLite (05 §5.5), so a restart does not
// reset them. A bucket is a name plus a hashed subject; each event is a row.
// Rejected requests are not recorded, so a client that keeps trying does not
// extend its own lock.
import type { DatabaseSync } from "node:sqlite";
import type { RateLimitKey } from "@jetlag/api";
import type { Clock } from "@jetlag/time";
import type { RateLimiter } from "../api/context.ts";
import { instantFromDb, instantToDb } from "../db/time.ts";
import { transaction } from "../db/transaction.ts";
import type { KeyedHasher } from "./keyed.ts";

export interface Limit {
  count: number;
  window: Temporal.Duration;
}

export type Bucket = readonly [name: string, limit: Limit];

export type Taken = { ok: true } | { ok: false; retryAfter: Temporal.Duration };

/** Events older than this are never needed by any limit. */
const KEEP = Temporal.Duration.from({ hours: 25 });
const PRUNE_EVERY = 500;

export class RateWindows {
  readonly #db: DatabaseSync;
  readonly #clock: Clock;
  #calls = 0;

  constructor(db: DatabaseSync, clock: Clock) {
    this.#db = db;
    this.#clock = clock;
  }

  /** Events in the bucket inside `window`, and the oldest one's time. */
  count(
    name: string,
    window: Temporal.Duration,
  ): { n: number; oldest: Temporal.Instant | null } {
    const since = instantToDb(this.#clock.now().subtract(window));
    const row = this.#db.prepare(
      `SELECT COUNT(*) AS n, MIN(at) AS oldest FROM rate_events
       WHERE bucket = ? AND at > ?`,
    ).get(name, since) as { n: number; oldest: string | null };
    return {
      n: row.n,
      oldest: row.oldest === null ? null : instantFromDb(row.oldest),
    };
  }

  /** Forgets every event of a bucket. */
  clear(name: string): void {
    this.#db.prepare("DELETE FROM rate_events WHERE bucket = ?").run(name);
  }

  /**
   * Counts one event in every bucket, or in none if any bucket is full. The
   * answer says how long until the fullest bucket has room again.
   */
  take(buckets: readonly Bucket[]): Taken {
    const now = this.#clock.now();
    return transaction(this.#db, () => {
      let wait: Temporal.Duration | null = null;
      for (const [name, limit] of buckets) {
        const since = instantToDb(now.subtract(limit.window));
        this.#db.prepare("DELETE FROM rate_events WHERE bucket = ? AND at <= ?")
          .run(name, since);
        const row = this.#db.prepare(
          `SELECT COUNT(*) AS n, MIN(at) AS oldest FROM rate_events
           WHERE bucket = ?`,
        ).get(name) as { n: number; oldest: string | null };
        if (row.n >= limit.count && row.oldest !== null) {
          const free = instantFromDb(row.oldest).add(limit.window);
          const left = now.until(free);
          if (wait === null || Temporal.Duration.compare(left, wait) > 0) {
            wait = left;
          }
        }
      }
      if (wait !== null) return { ok: false, retryAfter: wait };
      const at = instantToDb(now);
      for (const [name] of buckets) {
        this.#db.prepare("INSERT INTO rate_events (bucket, at) VALUES (?, ?)")
          .run(name, at);
      }
      if (++this.#calls % PRUNE_EVERY === 0) {
        this.#db.prepare("DELETE FROM rate_events WHERE at <= ?").run(
          instantToDb(now.subtract(KEEP)),
        );
      }
      return { ok: true };
    });
  }
}

export const DEFAULT_POLICY_LIMITS: Record<RateLimitKey, Limit> = {
  "public.default": {
    count: 120,
    window: Temporal.Duration.from({ minutes: 1 }),
  },
  "public.sensitive": {
    count: 30,
    window: Temporal.Duration.from({ minutes: 1 }),
  },
  "user.default": {
    count: 240,
    window: Temporal.Duration.from({ minutes: 1 }),
  },
};

/** The limiter behind the `rateLimit` of route policies (05 §4.5). */
export class WindowRateLimiter implements RateLimiter {
  readonly #windows: RateWindows;
  readonly #hasher: KeyedHasher;
  readonly #limits: Record<RateLimitKey, Limit>;

  constructor(
    windows: RateWindows,
    hasher: KeyedHasher,
    limits: Record<RateLimitKey, Limit> = DEFAULT_POLICY_LIMITS,
  ) {
    this.#windows = windows;
    this.#hasher = hasher;
    this.#limits = limits;
  }

  async allow(key: RateLimitKey, subject: string): Promise<boolean> {
    const bucket = `policy:${key}:${await this.#hasher.hex(
      "subject",
      subject,
    )}`;
    return this.#windows.take([[bucket, this.#limits[key]]]).ok;
  }
}
