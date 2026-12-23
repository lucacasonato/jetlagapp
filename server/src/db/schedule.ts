// `schedule_index` keeps each scheduled local time (RFC 9557) next to the
// instant derived from it, so scheduling queries need no conversion
// (05 §2.6.3). The instant is recomputed on write and on every boot, because
// a tz database update can move it.
import type { DatabaseSync } from "node:sqlite";
import { transaction } from "./transaction.ts";
import { zonedFromDb, zonedInstantToDb, zonedToDb } from "./time.ts";

/** Inserts or updates one scheduled time for a game. */
export function putScheduledTime(
  db: DatabaseSync,
  gameId: string,
  kind: string,
  value: Temporal.ZonedDateTime,
): void {
  db.prepare(
    `INSERT INTO schedule_index (game_id, kind, at_instant, source_zoned)
     VALUES (?, ?, ?, ?)
     ON CONFLICT (game_id, kind, source_zoned)
     DO UPDATE SET at_instant = excluded.at_instant`,
  ).run(gameId, kind, zonedInstantToDb(value), zonedToDb(value));
}

/** Recomputes every derived instant. Returns how many rows changed. */
export function recomputeScheduledInstants(db: DatabaseSync): number {
  const rows = db.prepare(
    "SELECT id, at_instant, source_zoned FROM schedule_index",
  ).all() as { id: number; at_instant: string; source_zoned: string }[];
  const update = db.prepare(
    "UPDATE schedule_index SET at_instant = ? WHERE id = ?",
  );
  return transaction(db, () => {
    let changed = 0;
    for (const row of rows) {
      const instant = zonedInstantToDb(zonedFromDb(row.source_zoned));
      if (instant !== row.at_instant) {
        update.run(instant, row.id);
        changed++;
      }
    }
    return changed;
  });
}
