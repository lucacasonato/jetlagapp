// Storage for client error fingerprints (05 §9.4, `client_errors` in
// ephemeral.db). Reports are scrubbed before they reach a store.
import type { DatabaseSync } from "node:sqlite";
import type { ErrorReport, ResolvedFrame } from "@jetlag/api";
import { zErrorReport } from "@jetlag/api";
import { z } from "zod";
import { instantFromDb, instantToDb } from "../db/time.ts";

export type SymbolicationState =
  | "resolved"
  | "partial"
  | "missing_maps"
  | "unsupported";

export interface StoredClientError {
  fingerprint: string;
  kind: ErrorReport["kind"];
  name: string;
  message: string;
  firstSeen: Temporal.Instant;
  lastSeen: Temporal.Instant;
  count: number;
  /** Bundle ids, most recent last, at most `MAX_RELEASES`. */
  releases: string[];
  /** The first report of this fingerprint, scrubbed. */
  sample: ErrorReport;
  stack: ResolvedFrame[] | null;
  symbolication: SymbolicationState | null;
}

export const MAX_RELEASES = 20;

/** Rows are kept this long after their last report (05 §9.4). */
export const RETENTION = Temporal.Duration.from({ hours: 24 * 30 });

export interface RecordedError {
  fingerprint: string;
  report: ErrorReport;
  now: Temporal.Instant;
  /** Reports this one stands for: its own count, times the sampling factor. */
  count: number;
}

export interface ErrorPageCursor {
  lastSeen: Temporal.Instant;
  fingerprint: string;
}

export interface ClientErrorStore {
  /** Creates or updates the row. Returns `true` if the fingerprint is new. */
  record(entry: RecordedError): boolean;
  get(fingerprint: string): StoredClientError | null;
  /** Newest `lastSeen` first. `after` continues a previous page. */
  list(limit: number, after?: ErrorPageCursor): StoredClientError[];
  /** Fingerprints that have no resolved stack yet, oldest first. */
  unresolved(limit: number): string[];
  setResolved(
    fingerprint: string,
    stack: ResolvedFrame[] | null,
    state: SymbolicationState,
  ): void;
  /** Deletes rows last seen before `before`. Returns how many. */
  purge(before: Temporal.Instant): number;
}

function mergeReleases(existing: string[], bundleId: string): string[] {
  if (existing.includes(bundleId)) return existing;
  return [...existing, bundleId].slice(-MAX_RELEASES);
}

export class MemoryClientErrorStore implements ClientErrorStore {
  readonly #rows = new Map<string, StoredClientError>();

  record(entry: RecordedError): boolean {
    const { report, now, fingerprint } = entry;
    const row = this.#rows.get(fingerprint);
    if (row === undefined) {
      this.#rows.set(fingerprint, {
        fingerprint,
        kind: report.kind,
        name: report.name,
        message: report.message,
        firstSeen: now,
        lastSeen: now,
        count: entry.count,
        releases: [report.release.bundleId],
        sample: report,
        stack: null,
        symbolication: null,
      });
      return true;
    }
    row.lastSeen = now;
    row.count += entry.count;
    row.releases = mergeReleases(row.releases, report.release.bundleId);
    return false;
  }

  get(fingerprint: string): StoredClientError | null {
    return this.#rows.get(fingerprint) ?? null;
  }

  list(limit: number, after?: ErrorPageCursor): StoredClientError[] {
    return [...this.#rows.values()]
      .sort((a, b) =>
        Temporal.Instant.compare(b.lastSeen, a.lastSeen) ||
        (a.fingerprint < b.fingerprint ? 1 : -1)
      )
      .filter((row) => {
        if (after === undefined) return true;
        const order = Temporal.Instant.compare(row.lastSeen, after.lastSeen);
        return order < 0 ||
          (order === 0 && row.fingerprint < after.fingerprint);
      })
      .slice(0, limit);
  }

  unresolved(limit: number): string[] {
    return [...this.#rows.values()]
      .filter((row) => row.symbolication === null)
      .sort((a, b) => Temporal.Instant.compare(a.firstSeen, b.firstSeen))
      .slice(0, limit)
      .map((row) => row.fingerprint);
  }

  setResolved(
    fingerprint: string,
    stack: ResolvedFrame[] | null,
    state: SymbolicationState,
  ): void {
    const row = this.#rows.get(fingerprint);
    if (row === undefined) return;
    row.stack = stack;
    row.symbolication = state;
  }

  purge(before: Temporal.Instant): number {
    let n = 0;
    for (const [key, row] of this.#rows) {
      if (Temporal.Instant.compare(row.lastSeen, before) < 0) {
        this.#rows.delete(key);
        n++;
      }
    }
    return n;
  }
}

interface Row {
  fingerprint: string;
  kind: string;
  name: string;
  message: string;
  first_seen: string;
  last_seen: string;
  count: number;
  releases_json: string;
  sample_report_json: string;
  resolved_stack_json: string | null;
  symbolication: string | null;
}

/** The sample is stored in its wire form, so decoding runs the codecs again. */
function encodeReport(report: ErrorReport): string {
  return JSON.stringify(z.encode(zErrorReport, report));
}

function decodeReport(json: string): ErrorReport {
  return z.decode(zErrorReport, JSON.parse(json));
}

function fromRow(row: Row): StoredClientError {
  return {
    fingerprint: row.fingerprint,
    kind: row.kind as ErrorReport["kind"],
    name: row.name,
    message: row.message,
    firstSeen: instantFromDb(row.first_seen),
    lastSeen: instantFromDb(row.last_seen),
    count: row.count,
    releases: JSON.parse(row.releases_json) as string[],
    sample: decodeReport(row.sample_report_json),
    stack: row.resolved_stack_json === null
      ? null
      : JSON.parse(row.resolved_stack_json) as ResolvedFrame[],
    symbolication: row.symbolication as SymbolicationState | null,
  };
}

export class SqliteClientErrorStore implements ClientErrorStore {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  record(entry: RecordedError): boolean {
    const { report, now, fingerprint } = entry;
    const at = instantToDb(now);
    const existing = this.#db.prepare(
      "SELECT releases_json FROM client_errors WHERE fingerprint = ?",
    ).get(fingerprint) as { releases_json: string } | undefined;
    if (existing === undefined) {
      this.#db.prepare(
        `INSERT INTO client_errors (fingerprint, kind, name, message,
           first_seen, last_seen, count, releases_json, sample_report_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        fingerprint,
        report.kind,
        report.name,
        report.message,
        at,
        at,
        entry.count,
        JSON.stringify([report.release.bundleId]),
        encodeReport(report),
      );
      return true;
    }
    const releases = mergeReleases(
      JSON.parse(existing.releases_json) as string[],
      report.release.bundleId,
    );
    this.#db.prepare(
      `UPDATE client_errors SET last_seen = ?, count = count + ?,
         releases_json = ? WHERE fingerprint = ?`,
    ).run(at, entry.count, JSON.stringify(releases), fingerprint);
    return false;
  }

  get(fingerprint: string): StoredClientError | null {
    const row = this.#db.prepare(
      "SELECT * FROM client_errors WHERE fingerprint = ?",
    ).get(fingerprint) as Row | undefined;
    return row === undefined ? null : fromRow(row);
  }

  list(limit: number, after?: ErrorPageCursor): StoredClientError[] {
    const rows = (after === undefined
      ? this.#db.prepare(
        `SELECT * FROM client_errors
         ORDER BY last_seen DESC, fingerprint DESC LIMIT ?`,
      ).all(limit)
      : this.#db.prepare(
        `SELECT * FROM client_errors
         WHERE last_seen < ?1 OR (last_seen = ?1 AND fingerprint < ?2)
         ORDER BY last_seen DESC, fingerprint DESC LIMIT ?3`,
      ).all(
        instantToDb(after.lastSeen),
        after.fingerprint,
        limit,
      )) as unknown as Row[];
    return rows.map(fromRow);
  }

  unresolved(limit: number): string[] {
    return (this.#db.prepare(
      `SELECT fingerprint FROM client_errors WHERE symbolication IS NULL
       ORDER BY first_seen LIMIT ?`,
    ).all(limit) as { fingerprint: string }[]).map((r) => r.fingerprint);
  }

  setResolved(
    fingerprint: string,
    stack: ResolvedFrame[] | null,
    state: SymbolicationState,
  ): void {
    this.#db.prepare(
      `UPDATE client_errors SET resolved_stack_json = ?, symbolication = ?
       WHERE fingerprint = ?`,
    ).run(stack === null ? null : JSON.stringify(stack), state, fingerprint);
  }

  purge(before: Temporal.Instant): number {
    const result = this.#db.prepare(
      "DELETE FROM client_errors WHERE last_seen < ?",
    ).run(instantToDb(before));
    return Number(result.changes);
  }
}
