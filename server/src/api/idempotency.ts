import type { ProblemCode, ProblemData } from "@jetlag/api";

/** What the server answered the first time. JSON only, so SQLite can hold it. */
export type StoredResult =
  | { kind: "ok"; output: unknown }
  | { kind: "problem"; code: ProblemCode; data: ProblemData };

export type BeginResult =
  | { state: "new" }
  | { state: "replay"; result: StoredResult }
  /** The same key was used for a different request. */
  | { state: "conflict" }
  /** The first request with this key is still running. */
  | { state: "in_progress" };

export interface BeginInput {
  /** The user id, or `anonymous`. Keys of different scopes never meet. */
  scope: string;
  key: string;
  /** Hash of method, path and body. */
  fingerprint: string;
  now: Temporal.Instant;
  /** `null` keeps the result for good (game intents, 05 §4.3). */
  expiresAt: Temporal.Instant | null;
  /** A reservation that was never completed is free again after this. */
  pendingUntil: Temporal.Instant;
}

/**
 * Remembers results by `(scope, key)` so a retry gets the first answer.
 * `SqliteIdempotencyStore` is the durable one; game intents also keep their
 * own record in `intent_results`.
 */
export interface IdempotencyStore {
  begin(input: BeginInput): Promise<BeginResult>;
  complete(scope: string, key: string, result: StoredResult): Promise<void>;
  /** Forgets a reservation, so the client can retry with the same key. */
  release(scope: string, key: string): Promise<void>;
}

interface Entry {
  fingerprint: string;
  expiresAt: Temporal.Instant | null;
  pendingUntil: Temporal.Instant;
  result: StoredResult | null;
}

/** Process-local store for tests and the local stack. Not durable. */
export class MemoryIdempotencyStore implements IdempotencyStore {
  readonly #entries = new Map<string, Entry>();

  begin(input: BeginInput): Promise<BeginResult> {
    const id = `${input.scope}\n${input.key}`;
    const entry = this.#entries.get(id);
    if (entry !== undefined) {
      const expired = entry.expiresAt !== null &&
        Temporal.Instant.compare(entry.expiresAt, input.now) <= 0;
      const abandoned = entry.result === null &&
        Temporal.Instant.compare(entry.pendingUntil, input.now) <= 0;
      if (!expired && !abandoned) {
        if (entry.fingerprint !== input.fingerprint) {
          return Promise.resolve({ state: "conflict" });
        }
        return Promise.resolve(
          entry.result === null
            ? { state: "in_progress" }
            : { state: "replay", result: entry.result },
        );
      }
    }
    this.#entries.set(id, {
      fingerprint: input.fingerprint,
      expiresAt: input.expiresAt,
      pendingUntil: input.pendingUntil,
      result: null,
    });
    return Promise.resolve({ state: "new" });
  }

  complete(scope: string, key: string, result: StoredResult): Promise<void> {
    const entry = this.#entries.get(`${scope}\n${key}`);
    if (entry !== undefined) entry.result = result;
    return Promise.resolve();
  }

  release(scope: string, key: string): Promise<void> {
    this.#entries.delete(`${scope}\n${key}`);
    return Promise.resolve();
  }

  /** Test helper. */
  get size(): number {
    return this.#entries.size;
  }
}
