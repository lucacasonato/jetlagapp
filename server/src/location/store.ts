// `location_samples` and `location_latest` in ephemeral.db (05 §3.1, §8.2).
// Rows are keyed by game and account, and a fix is identified by its capture
// time, so an upload that is sent twice writes one row.
import type { DatabaseSync } from "node:sqlite";
import { instantFromDb, instantToDb, transaction } from "../db/mod.ts";

export type FixSource = "fg" | "bg" | "sig";

/** One stored position. Coordinates are quantized to 1e-7 degrees. */
export interface Sample {
  gameId: string;
  userId: string;
  at: Temporal.Instant;
  receivedAt: Temporal.Instant;
  lat: number;
  lng: number;
  accM: number;
  speed?: number;
  heading?: number;
  alt?: number;
  altAcc?: number;
  source: FixSource;
}

interface Row {
  game_id: string;
  user_id: string;
  captured_at: string;
  received_at: string;
  lat: number;
  lng: number;
  acc_m: number | null;
  speed: number | null;
  heading: number | null;
  alt: number | null;
  alt_acc: number | null;
  source: FixSource;
}

function sampleOf(row: Row): Sample {
  return {
    gameId: row.game_id,
    userId: row.user_id,
    at: instantFromDb(row.captured_at),
    receivedAt: instantFromDb(row.received_at),
    lat: row.lat,
    lng: row.lng,
    accM: row.acc_m ?? 0,
    ...(row.speed === null ? {} : { speed: row.speed }),
    ...(row.heading === null ? {} : { heading: row.heading }),
    ...(row.alt === null ? {} : { alt: row.alt }),
    ...(row.alt_acc === null ? {} : { altAcc: row.alt_acc }),
    source: row.source,
  };
}

const COLUMNS =
  "game_id, user_id, captured_at, received_at, lat, lng, acc_m, speed, heading, alt, alt_acc, source";

export class LocationStore {
  readonly #db: DatabaseSync;

  constructor(ephemeral: DatabaseSync) {
    this.#db = ephemeral;
  }

  /**
   * Writes samples in one transaction. A sample with the same game, account
   * and capture time as a stored one is ignored. `location_latest` keeps the
   * newest capture time per account.
   */
  add(samples: readonly Sample[]): void {
    if (samples.length === 0) return;
    const insert = this.#db.prepare(
      `INSERT OR IGNORE INTO location_samples (${COLUMNS})
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const latest = this.#db.prepare(
      `INSERT INTO location_latest (${COLUMNS})
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (game_id, user_id) DO UPDATE SET
         captured_at = excluded.captured_at, received_at = excluded.received_at,
         lat = excluded.lat, lng = excluded.lng, acc_m = excluded.acc_m,
         speed = excluded.speed, heading = excluded.heading,
         alt = excluded.alt, alt_acc = excluded.alt_acc, source = excluded.source
       WHERE excluded.captured_at > location_latest.captured_at`,
    );
    transaction(this.#db, () => {
      for (const s of samples) {
        const values = [
          s.gameId,
          s.userId,
          instantToDb(s.at),
          instantToDb(s.receivedAt),
          s.lat,
          s.lng,
          s.accM,
          s.speed ?? null,
          s.heading ?? null,
          s.alt ?? null,
          s.altAcc ?? null,
          s.source,
        ];
        insert.run(...values);
        latest.run(...values);
      }
    });
  }

  /** The newest sample of an account in a game, by capture time. */
  latest(gameId: string, userId: string): Sample | undefined {
    const row = this.#db.prepare(
      `SELECT ${COLUMNS} FROM location_latest WHERE game_id = ? AND user_id = ?`,
    ).get(gameId, userId) as Row | undefined;
    return row === undefined ? undefined : sampleOf(row);
  }

  /** Samples of an account, oldest first, captured in `[from, to)`. */
  samples(
    gameId: string,
    userId: string,
    from: Temporal.Instant,
    to: Temporal.Instant,
  ): Sample[] {
    return (this.#db.prepare(
      `SELECT ${COLUMNS} FROM location_samples
       WHERE game_id = ? AND user_id = ? AND captured_at >= ? AND captured_at < ?
       ORDER BY captured_at`,
    ).all(
      gameId,
      userId,
      instantToDb(from),
      instantToDb(to),
    ) as unknown as Row[])
      .map(sampleOf);
  }

  /** Games that have rows. */
  games(): string[] {
    return (this.#db.prepare(
      `SELECT game_id FROM location_samples
       UNION SELECT game_id FROM location_latest`,
    ).all() as { game_id: string }[]).map((r) => r.game_id);
  }

  /** Deletes everything of a game. Returns the number of samples removed. */
  deleteGame(gameId: string): number {
    return transaction(this.#db, () => {
      this.#db.prepare("DELETE FROM location_latest WHERE game_id = ?").run(
        gameId,
      );
      return Number(
        this.#db.prepare("DELETE FROM location_samples WHERE game_id = ?").run(
          gameId,
        ).changes,
      );
    });
  }

  /** Deletes samples received before `before`, in any game. Returns the count. */
  deleteReceivedBefore(before: Temporal.Instant): number {
    return transaction(this.#db, () => {
      this.#db.prepare("DELETE FROM location_latest WHERE received_at < ?")
        .run(instantToDb(before));
      return Number(
        this.#db.prepare("DELETE FROM location_samples WHERE received_at < ?")
          .run(instantToDb(before)).changes,
      );
    });
  }

  count(): number {
    return (this.#db.prepare("SELECT count(*) AS n FROM location_samples")
      .get() as { n: number }).n;
  }
}
