// The durable idempotency store: `idempotency_keys` in ephemeral.db. The
// calls are synchronous SQLite calls with no `await` between the read and the
// write, so two requests with one key cannot both get `new`.
import type { DatabaseSync } from "node:sqlite";
import { instantToDb } from "../db/time.ts";
import { transaction } from "../db/transaction.ts";
import type {
  BeginInput,
  BeginResult,
  IdempotencyStore,
  StoredResult,
} from "./idempotency.ts";

interface Row {
  fingerprint: string;
  expires_at: string | null;
  pending_until: string;
  result_json: string | null;
}

export class SqliteIdempotencyStore implements IdempotencyStore {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  begin(input: BeginInput): Promise<BeginResult> {
    const now = instantToDb(input.now);
    return Promise.resolve(transaction(this.#db, (): BeginResult => {
      const row = this.#db.prepare(
        `SELECT fingerprint, expires_at, pending_until, result_json
         FROM idempotency_keys WHERE scope = ? AND key = ?`,
      ).get(input.scope, input.key) as Row | undefined;
      if (row !== undefined) {
        const expired = row.expires_at !== null && row.expires_at <= now;
        const abandoned = row.result_json === null && row.pending_until <= now;
        if (!expired && !abandoned) {
          if (row.fingerprint !== input.fingerprint) {
            return { state: "conflict" };
          }
          return row.result_json === null ? { state: "in_progress" } : {
            state: "replay",
            result: JSON.parse(row.result_json) as StoredResult,
          };
        }
      }
      this.#db.prepare(
        `INSERT OR REPLACE INTO idempotency_keys
           (scope, key, fingerprint, expires_at, pending_until, result_json)
         VALUES (?, ?, ?, ?, ?, NULL)`,
      ).run(
        input.scope,
        input.key,
        input.fingerprint,
        input.expiresAt === null ? null : instantToDb(input.expiresAt),
        instantToDb(input.pendingUntil),
      );
      return { state: "new" };
    }));
  }

  complete(scope: string, key: string, result: StoredResult): Promise<void> {
    this.#db.prepare(
      "UPDATE idempotency_keys SET result_json = ? WHERE scope = ? AND key = ?",
    ).run(JSON.stringify(result), scope, key);
    return Promise.resolve();
  }

  release(scope: string, key: string): Promise<void> {
    this.#db.prepare(
      "DELETE FROM idempotency_keys WHERE scope = ? AND key = ?",
    ).run(scope, key);
    return Promise.resolve();
  }

  /**
   * Deletes results past their expiry and reservations that were never
   * completed. Returns how many rows went.
   */
  purge(now: Temporal.Instant): number {
    const at = instantToDb(now);
    const result = this.#db.prepare(
      `DELETE FROM idempotency_keys
       WHERE (expires_at IS NOT NULL AND expires_at <= ?1)
          OR (result_json IS NULL AND pending_until <= ?1)`,
    ).run(at);
    return Number(result.changes);
  }
}
