import type { DatabaseSync } from "node:sqlite";

let savepointCounter = 0;

/**
 * Runs `fn` in a transaction and commits if it returns, rolls back if it
 * throws. Nested calls become savepoints, so a caller can wrap several store
 * calls into one atomic write (05 §2.3 step 4). `fn` must be synchronous.
 */
export function transaction<T>(db: DatabaseSync, fn: () => T): T {
  const nested = db.isTransaction;
  const savepoint = `jetlag_sp_${++savepointCounter}`;
  db.exec(nested ? `SAVEPOINT ${savepoint}` : "BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec(nested ? `RELEASE ${savepoint}` : "COMMIT");
    return result;
  } catch (error) {
    if (nested) {
      db.exec(`ROLLBACK TO ${savepoint}; RELEASE ${savepoint}`);
    } else if (db.isTransaction) {
      db.exec("ROLLBACK");
    }
    throw error;
  }
}
