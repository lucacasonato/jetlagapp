import { DatabaseSync } from "node:sqlite";
import { migrate } from "./migrate.ts";
import type { Migration, MigrationResult } from "./migrate.ts";
import { ephemeralMigrations, mainMigrations } from "./migrations.ts";

/** Pragmas from 05 §3.1. WAL is a no-op for `:memory:`. */
export function openDatabase(path: string): DatabaseSync {
  const db = new DatabaseSync(path);
  db.exec(
    "PRAGMA journal_mode = WAL;" +
      "PRAGMA synchronous = NORMAL;" +
      "PRAGMA busy_timeout = 5000;" +
      "PRAGMA foreign_keys = ON;",
  );
  return db;
}

/** Opens `path` and brings it up to date. Closes it again if that fails. */
export function openMigrated(
  path: string,
  migrations: readonly Migration[],
): { db: DatabaseSync; migration: MigrationResult } {
  const db = openDatabase(path);
  try {
    return { db, migration: migrate(db, migrations) };
  } catch (error) {
    db.close();
    throw error;
  }
}

export interface Storage {
  /** Accounts, rooms, games, events (05 §3.1). */
  main: DatabaseSync;
  /** Location, outboxes, heartbeat. */
  ephemeral: DatabaseSync;
  migrations: { main: MigrationResult; ephemeral: MigrationResult };
  close(): void;
}

/**
 * Opens `main.db` and `ephemeral.db` in `dir` (created if missing) and
 * migrates both. `":memory:"` gives two private in-memory databases.
 */
export function openStorage(dir: string): Storage {
  let mainPath = ":memory:";
  let ephemeralPath = ":memory:";
  if (dir !== ":memory:") {
    Deno.mkdirSync(dir, { recursive: true });
    mainPath = `${dir}/main.db`;
    ephemeralPath = `${dir}/ephemeral.db`;
  }
  const main = openMigrated(mainPath, mainMigrations);
  let ephemeral;
  try {
    ephemeral = openMigrated(ephemeralPath, ephemeralMigrations);
  } catch (error) {
    main.db.close();
    throw error;
  }
  return {
    main: main.db,
    ephemeral: ephemeral.db,
    migrations: { main: main.migration, ephemeral: ephemeral.migration },
    close() {
      ephemeral.db.close();
      main.db.close();
    },
  };
}
