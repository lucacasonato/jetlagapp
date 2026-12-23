// `push_outbox` in ephemeral.db (05 §7.2 step 5). One row per device and
// notification. Rows carry the message key and arguments, not text, so the
// text is rendered when the row is sent.
import type { DatabaseSync } from "node:sqlite";
import { decodeJson, encodeJson } from "../game/codec.ts";
import { instantFromDb, instantToDb } from "../db/time.ts";
import type { PushChannel } from "./policy.ts";
import type { RoomContext } from "./render.ts";

export type OutboxStatus = "pending" | "sent" | "failed" | "expired";

export interface OutboxRow {
  id: string;
  deviceId: string;
  gameId: string | null;
  /** `push.<id>`; the text keys are `<messageKey>.title` and `.body`. */
  messageKey: string;
  args: Record<string, unknown>;
  locale: string;
  collapseKey: string | null;
  /** Retries stop here. */
  notAfter: Temporal.Instant | null;
  urgency: "normal" | "high";
  channel: PushChannel;
  context: RoomContext;
  /** Route and ids for the payload. */
  data: Record<string, string>;
  status: OutboxStatus;
  attempts: number;
}

interface DbRow {
  id: string;
  device_id: string;
  game_id: string | null;
  message_key: string;
  args_json: string;
  locale: string;
  collapse_key: string | null;
  not_after: string | null;
  urgency: "normal" | "high";
  channel: PushChannel;
  context_json: string;
  data_json: string;
  status: OutboxStatus;
  attempts: number;
}

function toRow(row: DbRow): OutboxRow {
  return {
    id: row.id,
    deviceId: row.device_id,
    gameId: row.game_id,
    messageKey: row.message_key,
    args: decodeJson(JSON.parse(row.args_json)) as Record<string, unknown>,
    locale: row.locale,
    collapseKey: row.collapse_key,
    notAfter: row.not_after === null ? null : instantFromDb(row.not_after),
    urgency: row.urgency,
    channel: row.channel,
    context: JSON.parse(row.context_json) as RoomContext,
    data: JSON.parse(row.data_json) as Record<string, string>,
    status: row.status,
    attempts: row.attempts,
  };
}

export class PushOutbox {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  /**
   * Adds a pending row. An older pending row for the same device and collapse
   * key is replaced: the newer push says what the older one would have.
   */
  enqueue(row: Omit<OutboxRow, "status" | "attempts">): void {
    if (row.collapseKey !== null) {
      this.#db.prepare(
        `UPDATE push_outbox SET status = 'expired'
         WHERE device_id = ? AND collapse_key = ? AND status = 'pending'`,
      ).run(row.deviceId, row.collapseKey);
    }
    this.#db.prepare(
      `INSERT INTO push_outbox (id, device_id, game_id, message_key, args_json, locale,
         collapse_key, not_after, urgency, channel, context_json, data_json, status, attempts)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0)`,
    ).run(
      row.id,
      row.deviceId,
      row.gameId,
      row.messageKey,
      JSON.stringify(encodeJson(row.args)),
      row.locale,
      row.collapseKey,
      row.notAfter === null ? null : instantToDb(row.notAfter),
      row.urgency,
      row.channel,
      JSON.stringify(row.context),
      JSON.stringify(row.data),
    );
  }

  get(id: string): OutboxRow | undefined {
    const row = this.#db.prepare("SELECT * FROM push_outbox WHERE id = ?")
      .get(id) as DbRow | undefined;
    return row === undefined ? undefined : toRow(row);
  }

  pending(): OutboxRow[] {
    return (this.#db.prepare(
      "SELECT * FROM push_outbox WHERE status = 'pending' ORDER BY rowid",
    ).all() as unknown as DbRow[]).map(toRow);
  }

  all(): OutboxRow[] {
    return (this.#db.prepare("SELECT * FROM push_outbox ORDER BY rowid")
      .all() as unknown as DbRow[]).map(toRow);
  }

  /** Counts an attempt and returns the new count. */
  attempt(id: string): number {
    this.#db.prepare(
      "UPDATE push_outbox SET attempts = attempts + 1 WHERE id = ?",
    ).run(id);
    return (this.#db.prepare("SELECT attempts FROM push_outbox WHERE id = ?")
      .get(id) as { attempts: number }).attempts;
  }

  /** Closes a row, unless a newer push already replaced it mid-send. */
  finish(id: string, status: Exclude<OutboxStatus, "pending">): void {
    this.#db.prepare(
      "UPDATE push_outbox SET status = ? WHERE id = ? AND status = 'pending'",
    ).run(status, id);
  }

  /**
   * The subject is resolved (the question was answered, the pause ended):
   * stop retrying its pending pushes. Returns the ids that were cancelled.
   */
  expireCollapseKey(collapseKey: string): string[] {
    const ids = (this.#db.prepare(
      "SELECT id FROM push_outbox WHERE collapse_key = ? AND status = 'pending'",
    ).all(collapseKey) as { id: string }[]).map((r) => r.id);
    this.#db.prepare(
      "UPDATE push_outbox SET status = 'expired' WHERE collapse_key = ? AND status = 'pending'",
    ).run(collapseKey);
    return ids;
  }

  /** Deletes rows that were finished before `before`. */
  prune(before: Temporal.Instant): number {
    // Rows have no creation time, so only rows whose `not_after` has passed.
    const result = this.#db.prepare(
      "DELETE FROM push_outbox WHERE status <> 'pending' AND not_after IS NOT NULL AND not_after < ?",
    ).run(instantToDb(before));
    return Number(result.changes);
  }
}
