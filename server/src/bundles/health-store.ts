// Where the release-health counts live (05 §9.2, §9.5). `MemoryHealthStore`
// is for tests and the bare app. `SqliteHealthStore` keeps the counts in
// `ephemeral.db` (`bundle_health*`), so a restart does not reset a bundle's
// window and its baseline.
//
// Reports and sessions are summed per second. Times are floored to the second.
import type { DatabaseSync } from "node:sqlite";
import { instantFromDb, instantToDb } from "../db/time.ts";

export interface HealthStore {
  /** Marks the fingerprint as new for the bundle. */
  addFingerprint(bundleId: string, fingerprint: string): void;
  hasFingerprint(bundleId: string, fingerprint: string): boolean;
  fingerprintCount(bundleId: string): number;
  /** First report of a new fingerprint of the bundle, and the reports in its first window. */
  first(bundleId: string): { at: Temporal.Instant; window: number } | null;
  setFirst(bundleId: string, at: Temporal.Instant): void;
  addFirstWindow(bundleId: string, count: number): void;
  addEvent(
    bundleId: string,
    fingerprint: string,
    at: Temporal.Instant,
    count: number,
  ): void;
  /** Reports per fingerprint at or after `since`. */
  eventsSince(
    bundleId: string,
    since: Temporal.Instant,
  ): { fingerprint: string; count: number }[];
  addSessions(bundleId: string, at: Temporal.Instant, count: number): void;
  sessionsSince(bundleId: string, since: Temporal.Instant): number;
  /** Drops reports and sessions before `before`. Returns how many rows. */
  purgeCounts(before: Temporal.Instant): number;
  /** Drops fingerprints of bundles whose first report was before `before`. */
  purgeBundles(before: Temporal.Instant): number;
}

const floor = (at: Temporal.Instant): Temporal.Instant =>
  at.round({ smallestUnit: "second", roundingMode: "floor" });

interface MemoryBundle {
  fingerprints: Set<string>;
  first: { at: Temporal.Instant; window: number } | null;
  /** Reports per fingerprint, by the second. */
  events: Map<string, Map<string, number>>;
  sessions: Map<string, number>;
}

export class MemoryHealthStore implements HealthStore {
  readonly #bundles = new Map<string, MemoryBundle>();

  #bundle(id: string): MemoryBundle {
    let bundle = this.#bundles.get(id);
    if (bundle === undefined) {
      bundle = {
        fingerprints: new Set(),
        first: null,
        events: new Map(),
        sessions: new Map(),
      };
      this.#bundles.set(id, bundle);
    }
    return bundle;
  }

  addFingerprint(bundleId: string, fingerprint: string): void {
    this.#bundle(bundleId).fingerprints.add(fingerprint);
  }

  hasFingerprint(bundleId: string, fingerprint: string): boolean {
    return this.#bundles.get(bundleId)?.fingerprints.has(fingerprint) ?? false;
  }

  fingerprintCount(bundleId: string): number {
    return this.#bundles.get(bundleId)?.fingerprints.size ?? 0;
  }

  first(bundleId: string): { at: Temporal.Instant; window: number } | null {
    return this.#bundles.get(bundleId)?.first ?? null;
  }

  setFirst(bundleId: string, at: Temporal.Instant): void {
    const bundle = this.#bundle(bundleId);
    bundle.first ??= { at, window: 0 };
  }

  addFirstWindow(bundleId: string, count: number): void {
    const first = this.#bundle(bundleId).first;
    if (first !== null) first.window += count;
  }

  addEvent(
    bundleId: string,
    fingerprint: string,
    at: Temporal.Instant,
    count: number,
  ): void {
    const bundle = this.#bundle(bundleId);
    let seconds = bundle.events.get(fingerprint);
    if (seconds === undefined) {
      seconds = new Map();
      bundle.events.set(fingerprint, seconds);
    }
    const key = instantToDb(floor(at));
    seconds.set(key, (seconds.get(key) ?? 0) + count);
  }

  eventsSince(
    bundleId: string,
    since: Temporal.Instant,
  ): { fingerprint: string; count: number }[] {
    const from = instantToDb(floor(since));
    const out: { fingerprint: string; count: number }[] = [];
    for (
      const [fingerprint, seconds] of this.#bundles.get(bundleId)?.events ?? []
    ) {
      let count = 0;
      for (const [at, n] of seconds) if (at >= from) count += n;
      if (count > 0) out.push({ fingerprint, count });
    }
    return out;
  }

  addSessions(bundleId: string, at: Temporal.Instant, count: number): void {
    const bundle = this.#bundle(bundleId);
    const key = instantToDb(floor(at));
    bundle.sessions.set(key, (bundle.sessions.get(key) ?? 0) + count);
  }

  sessionsSince(bundleId: string, since: Temporal.Instant): number {
    const from = instantToDb(floor(since));
    let total = 0;
    for (const [at, n] of this.#bundles.get(bundleId)?.sessions ?? []) {
      if (at >= from) total += n;
    }
    return total;
  }

  purgeCounts(before: Temporal.Instant): number {
    const limit = instantToDb(floor(before));
    let removed = 0;
    for (const bundle of this.#bundles.values()) {
      for (const [fingerprint, seconds] of bundle.events) {
        for (const at of [...seconds.keys()]) {
          if (at < limit) {
            seconds.delete(at);
            removed++;
          }
        }
        if (seconds.size === 0) bundle.events.delete(fingerprint);
      }
      for (const at of [...bundle.sessions.keys()]) {
        if (at < limit) {
          bundle.sessions.delete(at);
          removed++;
        }
      }
    }
    return removed;
  }

  purgeBundles(before: Temporal.Instant): number {
    let removed = 0;
    for (const bundle of this.#bundles.values()) {
      if (
        bundle.first !== null &&
        Temporal.Instant.compare(bundle.first.at, before) < 0
      ) {
        removed += bundle.fingerprints.size;
        bundle.fingerprints.clear();
      }
    }
    return removed;
  }
}

export class SqliteHealthStore implements HealthStore {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  addFingerprint(bundleId: string, fingerprint: string): void {
    this.#db.prepare(
      `INSERT OR IGNORE INTO bundle_health_fingerprints (bundle_id, fingerprint)
       VALUES (?, ?)`,
    ).run(bundleId, fingerprint);
  }

  hasFingerprint(bundleId: string, fingerprint: string): boolean {
    return this.#db.prepare(
      `SELECT 1 FROM bundle_health_fingerprints
       WHERE bundle_id = ? AND fingerprint = ?`,
    ).get(bundleId, fingerprint) !== undefined;
  }

  fingerprintCount(bundleId: string): number {
    const row = this.#db.prepare(
      `SELECT count(*) AS n FROM bundle_health_fingerprints WHERE bundle_id = ?`,
    ).get(bundleId) as { n: number };
    return row.n;
  }

  first(bundleId: string): { at: Temporal.Instant; window: number } | null {
    const row = this.#db.prepare(
      `SELECT first_at, first_window FROM bundle_health WHERE bundle_id = ?`,
    ).get(bundleId) as
      | { first_at: string | null; first_window: number }
      | undefined;
    if (row === undefined || row.first_at === null) return null;
    return { at: instantFromDb(row.first_at), window: row.first_window };
  }

  setFirst(bundleId: string, at: Temporal.Instant): void {
    this.#db.prepare(
      "INSERT OR IGNORE INTO bundle_health (bundle_id, first_at) VALUES (?, ?)",
    ).run(bundleId, instantToDb(at));
  }

  addFirstWindow(bundleId: string, count: number): void {
    this.#db.prepare(
      `UPDATE bundle_health SET first_window = first_window + ?
       WHERE bundle_id = ?`,
    ).run(count, bundleId);
  }

  addEvent(
    bundleId: string,
    fingerprint: string,
    at: Temporal.Instant,
    count: number,
  ): void {
    this.#db.prepare(
      `INSERT INTO bundle_health_events (bundle_id, fingerprint, at, count)
       VALUES (?, ?, ?, ?)
       ON CONFLICT (bundle_id, fingerprint, at)
       DO UPDATE SET count = count + excluded.count`,
    ).run(bundleId, fingerprint, instantToDb(floor(at)), count);
  }

  eventsSince(
    bundleId: string,
    since: Temporal.Instant,
  ): { fingerprint: string; count: number }[] {
    return this.#db.prepare(
      `SELECT fingerprint, sum(count) AS count FROM bundle_health_events
       WHERE bundle_id = ? AND at >= ? GROUP BY fingerprint`,
    ).all(bundleId, instantToDb(floor(since))) as {
      fingerprint: string;
      count: number;
    }[];
  }

  addSessions(bundleId: string, at: Temporal.Instant, count: number): void {
    this.#db.prepare(
      `INSERT INTO bundle_health_sessions (bundle_id, at, count)
       VALUES (?, ?, ?)
       ON CONFLICT (bundle_id, at) DO UPDATE SET count = count + excluded.count`,
    ).run(bundleId, instantToDb(floor(at)), count);
  }

  sessionsSince(bundleId: string, since: Temporal.Instant): number {
    const row = this.#db.prepare(
      `SELECT coalesce(sum(count), 0) AS n FROM bundle_health_sessions
       WHERE bundle_id = ? AND at >= ?`,
    ).get(bundleId, instantToDb(floor(since))) as { n: number };
    return row.n;
  }

  purgeCounts(before: Temporal.Instant): number {
    const limit = instantToDb(floor(before));
    const events = this.#db.prepare(
      "DELETE FROM bundle_health_events WHERE at < ?",
    ).run(limit);
    const sessions = this.#db.prepare(
      "DELETE FROM bundle_health_sessions WHERE at < ?",
    ).run(limit);
    return Number(events.changes) + Number(sessions.changes);
  }

  purgeBundles(before: Temporal.Instant): number {
    const result = this.#db.prepare(
      `DELETE FROM bundle_health_fingerprints WHERE bundle_id IN (
         SELECT bundle_id FROM bundle_health WHERE first_at < ?)`,
    ).run(instantToDb(before));
    return Number(result.changes);
  }
}
