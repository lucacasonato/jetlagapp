import { DatabaseSync } from "node:sqlite";
import { decrypt } from "./age.ts";
import { latestManifest } from "./offsite.ts";
import { stateHash, stateHashOf } from "./state-hash.ts";
import type { StateHash } from "./state-hash.ts";
import type { ObjectStore } from "./store.ts";
import {
  ephemeralMigrations,
  mainMigrations,
  openMigrated,
} from "@jetlag/server/db";
import type { Migration } from "@jetlag/server/db";

/** The databases of 05 §3.1 and the migrations that belong to each. */
export const DATABASES: Record<string, readonly Migration[]> = {
  main: mainMigrations,
  ephemeral: ephemeralMigrations,
};

export interface Restorer {
  /** Restores the newest replica of database `name` into `output`. */
  restore(name: string, output: string): Promise<void>;
}

export interface DatabaseReport {
  name: string;
  path: string;
  /** Hash of the restored file, taken before anything opened it for writing. */
  hash: string;
  userVersion: number;
  tables: Record<string, number>;
  /** The hash the restore was compared with, if any. */
  expected?: string;
  /** Migrations the current build applied on top of the restored copy. */
  migrationsApplied: readonly string[];
  /** Games whose event log is not 1..n or whose snapshot is past its log. */
  brokenGames: readonly string[];
}

export interface DrillReport {
  databases: DatabaseReport[];
  /** Empty when the drill passed. */
  failures: string[];
}

/**
 * Checks a restored file: `integrity_check`, `foreign_key_check`, the state
 * hash (before anything writes to it), then opens it with the server's own
 * migrations and checks the event logs. Throws on the first corruption.
 */
export function verifyDatabase(
  name: string,
  path: string,
): Omit<DatabaseReport, "expected"> {
  const migrations = DATABASES[name];
  if (!migrations) throw new Error(`Unknown database: ${name}`);

  const ro = new DatabaseSync(path, { readOnly: true });
  let state: StateHash;
  try {
    const check = ro.prepare("PRAGMA integrity_check").all() as {
      integrity_check: string;
    }[];
    if (check.length !== 1 || check[0].integrity_check !== "ok") {
      throw new Error(`${name}: integrity_check: ${JSON.stringify(check)}`);
    }
    const foreign = ro.prepare("PRAGMA foreign_key_check").all();
    if (foreign.length > 0) {
      throw new Error(`${name}: ${foreign.length} foreign key violation(s)`);
    }
    state = stateHashOf(ro);
  } finally {
    ro.close();
  }

  const { db, migration } = openMigrated(path, migrations);
  try {
    const brokenGames = name === "main" ? brokenEventLogs(db) : [];
    return {
      name,
      path,
      hash: state.hash,
      userVersion: state.userVersion,
      tables: state.tables,
      migrationsApplied: migration.applied,
      brokenGames,
    };
  } finally {
    db.close();
  }
}

/** Event logs must be contiguous from 1, and snapshots can't be ahead of them. */
function brokenEventLogs(db: DatabaseSync): string[] {
  const rows = db.prepare(
    `SELECT game_id FROM game_events
       GROUP BY game_id HAVING MIN(seq) <> 1 OR MAX(seq) <> COUNT(*)
     UNION
     SELECT s.game_id FROM game_snapshots s
       WHERE s.seq > COALESCE(
         (SELECT MAX(seq) FROM game_events e WHERE e.game_id = s.game_id), 0)`,
  ).all() as { game_id: string }[];
  return rows.map((row) => row.game_id).sort();
}

export interface DrillOptions {
  /** Directory the databases are restored into. Created if missing. */
  scratchDir: string;
  /** Database names, normally `main` and `ephemeral`. */
  names: readonly string[];
  restorer: Restorer;
  /** Hashes to compare with, by database name. */
  expected?: Readonly<Record<string, string>>;
  /** Directory of live database files to hash instead of `expected`. */
  liveDir?: string;
  /**
   * With a comparison, retry a failed match this long. Replication is about a
   * second behind, so a live database that was written to just before may need
   * a moment.
   */
  wait?: Temporal.Duration;
  sleep?: (duration: Temporal.Duration) => Promise<void>;
}

const defaultSleep = (duration: Temporal.Duration) =>
  new Promise<void>((resolve) =>
    setTimeout(resolve, duration.total({ unit: "milliseconds" }))
  );

/**
 * Restores every database from its replica into a scratch directory, checks
 * it and compares its state hash with the expected one.
 */
export async function restoreDrill(
  options: DrillOptions,
): Promise<DrillReport> {
  await Deno.mkdir(options.scratchDir, { recursive: true });
  const sleep = options.sleep ?? defaultSleep;
  const databases: DatabaseReport[] = [];
  const failures: string[] = [];

  for (const name of options.names) {
    const expected = options.liveDir
      ? stateHash(`${options.liveDir}/${name}.db`).hash
      : options.expected?.[name];
    const deadline = Temporal.Now.instant().add(
      options.wait ?? Temporal.Duration.from({ seconds: 0 }),
    );
    for (let attempt = 1;; attempt++) {
      const path = `${options.scratchDir}/${name}.db`;
      for (const suffix of ["", "-wal", "-shm"]) {
        await Deno.remove(path + suffix).catch(() => {});
      }
      await options.restorer.restore(name, path);
      const report = verifyDatabase(name, path);
      if (expected === undefined || report.hash === expected) {
        databases.push({ ...report, expected });
        if (report.brokenGames.length > 0) {
          failures.push(
            `${name}: broken event logs: ${report.brokenGames.join(", ")}`,
          );
        }
        break;
      }
      if (Temporal.Instant.compare(Temporal.Now.instant(), deadline) >= 0) {
        databases.push({ ...report, expected });
        failures.push(
          `${name}: restored hash ${report.hash} differs from expected ` +
            `${expected} (after ${attempt} attempt(s))`,
        );
        break;
      }
      await sleep(Temporal.Duration.from({ seconds: 2 }));
    }
  }
  return { databases, failures };
}

export interface OffsiteDrillOptions {
  scratchDir: string;
  store: ObjectStore;
  prefix: string;
  name: string;
  /** `AGE-SECRET-KEY-1...`. Only ever on the operator's machine. */
  identity: string;
}

/** Restores the newest off-Railway copy and compares it with its manifest. */
export async function offsiteDrill(
  options: OffsiteDrillOptions,
): Promise<DrillReport> {
  await Deno.mkdir(options.scratchDir, { recursive: true });
  const latest = await latestManifest(
    options.store,
    options.prefix,
    options.name,
  );
  if (!latest) {
    return {
      databases: [],
      failures: [`no off-site copy of ${options.name} under ${options.prefix}`],
    };
  }
  const objectKey = latest.key.replace(/\.json$/, ".db.age");
  const plain = await decrypt(
    await options.store.get(objectKey),
    options.identity,
  );
  const path = `${options.scratchDir}/${options.name}.db`;
  for (const suffix of ["", "-wal", "-shm"]) {
    await Deno.remove(path + suffix).catch(() => {});
  }
  await Deno.writeFile(path, plain);
  const report = verifyDatabase(options.name, path);
  const failures: string[] = [];
  if (report.hash !== latest.manifest.stateHash) {
    failures.push(
      `${options.name}: restored hash ${report.hash} differs from the ` +
        `manifest ${latest.manifest.stateHash}`,
    );
  }
  if (report.brokenGames.length > 0) {
    failures.push(`broken event logs: ${report.brokenGames.join(", ")}`);
  }
  return {
    databases: [{ ...report, expected: latest.manifest.stateHash }],
    failures,
  };
}
