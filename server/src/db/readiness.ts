import type { ReadinessCheck } from "../server.ts";
import { currentVersion } from "./migrate.ts";
import type { Storage } from "./open.ts";
import { ephemeralMigrations, mainMigrations } from "./migrations.ts";

/**
 * `/readyz` checks for both databases: they answer a query and are at the
 * schema version this build expects.
 */
export function storageReadiness(storage: Storage): ReadinessCheck[] {
  const check = (
    name: string,
    db: Storage["main"],
    expected: number,
  ): ReadinessCheck => ({
    name,
    check() {
      db.prepare("SELECT 1").get();
      const version = currentVersion(db);
      if (version !== expected) {
        throw new Error(`schema version ${version}, expected ${expected}`);
      }
    },
  });
  return [
    check("main_db", storage.main, mainMigrations.length),
    check("ephemeral_db", storage.ephemeral, ephemeralMigrations.length),
  ];
}
