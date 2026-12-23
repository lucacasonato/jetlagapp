// Step 4 of the drain (05 §10.4): fold the WAL into the database files, then
// close them, so Litestream's last sync has little left to send.
import type { Storage } from "../db/open.ts";
import type { Logger } from "../log.ts";

/**
 * Runs `wal_checkpoint(TRUNCATE)` on both databases and closes them. A
 * checkpoint that can't complete (Litestream holds a read lock, or a reader is
 * open) reports `busy` and is not an error: the WAL stays and replays on the
 * next open.
 */
export function checkpointAndClose(storage: Storage, logger: Logger): void {
  for (const database of ["main", "ephemeral"] as const) {
    try {
      const row = storage[database].prepare("PRAGMA wal_checkpoint(TRUNCATE)")
        .get() as { busy: number } | undefined;
      logger.info("deploy.checkpoint", { database, busy: row?.busy ?? 0 });
    } catch (error) {
      logger.warn("deploy.checkpoint", {
        database,
        errorName: error instanceof Error ? error.name : "unknown",
      });
    }
  }
  storage.close();
}
