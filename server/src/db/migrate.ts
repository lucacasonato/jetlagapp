// Forward-only migrations (05 §3.2). Applied at process start, each in its
// own transaction together with the `PRAGMA user_version` bump. A database
// that is ahead of the code is refused.
import type { DatabaseSync } from "node:sqlite";

export interface Migration {
  /** 1-based, contiguous. */
  version: number;
  /** File name without extension, e.g. `0001_identity`. */
  name: string;
  sql: string;
}

export type MigrationErrorCode =
  | "db.ahead_of_code"
  | "db.migration_failed"
  | "db.invalid_migrations";

export class MigrationError extends Error {
  readonly code: MigrationErrorCode;

  constructor(code: MigrationErrorCode, message: string, cause?: unknown) {
    super(message, { cause });
    this.name = "MigrationError";
    this.code = code;
  }
}

export interface MigrationResult {
  from: number;
  to: number;
  applied: readonly string[];
}

/**
 * Builds the migration list from `{ "0001_name": sql }` pairs and checks that
 * versions start at 1 and have no gaps or duplicates.
 */
export function defineMigrations(
  files: Readonly<Record<string, string>>,
): Migration[] {
  const migrations = Object.entries(files).map(([name, sql]) => {
    const match = /^(\d{4})_[a-z0-9_]+$/.exec(name);
    if (match === null) {
      throw new MigrationError(
        "db.invalid_migrations",
        `Migration name must look like 0001_description: ${name}`,
      );
    }
    return { version: Number(match[1]), name, sql };
  }).sort((a, b) => a.version - b.version);
  migrations.forEach((m, i) => {
    if (m.version !== i + 1) {
      throw new MigrationError(
        "db.invalid_migrations",
        `Migration versions must be 1, 2, 3, ...; found ${m.name} at position ${
          i + 1
        }`,
      );
    }
  });
  return migrations;
}

export function currentVersion(db: DatabaseSync): number {
  const row = db.prepare("PRAGMA user_version").get() as {
    user_version: number;
  };
  return row.user_version;
}

/** Applies every migration newer than the database's `user_version`. */
export function migrate(
  db: DatabaseSync,
  migrations: readonly Migration[],
): MigrationResult {
  const latest = migrations.length;
  const from = currentVersion(db);
  if (from > latest) {
    throw new MigrationError(
      "db.ahead_of_code",
      `Database is at version ${from}, but this build only knows ${latest}. ` +
        "Refusing to start; deploy a newer build.",
    );
  }
  const applied: string[] = [];
  for (const migration of migrations.slice(from)) {
    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec(migration.sql);
      // `user_version` takes a literal, not a bound parameter.
      db.exec(`PRAGMA user_version = ${migration.version}`);
      const violations = db.prepare("PRAGMA foreign_key_check").all();
      if (violations.length > 0) {
        throw new Error(
          `${violations.length} foreign key violation(s) after the migration`,
        );
      }
      db.exec("COMMIT");
    } catch (error) {
      if (db.isTransaction) db.exec("ROLLBACK");
      throw new MigrationError(
        "db.migration_failed",
        `Migration ${migration.name} failed: ${
          error instanceof Error ? error.message : "unknown error"
        }`,
        error,
      );
    }
    applied.push(migration.name);
  }
  return { from, to: latest, applied };
}
