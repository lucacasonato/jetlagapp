import { ConfigError, parseConfig } from "./config.ts";
import { MigrationError, openStorage, storageReadiness } from "./db/mod.ts";
import type { Storage } from "./db/mod.ts";
import { startServer } from "./start.ts";

function main(): void {
  let config;
  try {
    config = parseConfig(Deno.env.toObject());
  } catch (error) {
    if (error instanceof ConfigError) {
      console.error(error.message);
      Deno.exit(1);
    }
    throw error;
  }

  // Migrations run before the server listens (05 §3.2). A database that is
  // ahead of this build stops the process here.
  let storage: Storage;
  try {
    storage = openStorage(config.dataDir);
  } catch (error) {
    if (error instanceof MigrationError) {
      console.error(`[${error.code}] ${error.message}`);
      Deno.exit(1);
    }
    throw error;
  }

  const server = startServer(config, { readiness: storageReadiness(storage) });
  for (const database of ["main", "ephemeral"] as const) {
    server.logger.info("db.migrated", {
      database,
      from: storage.migrations[database].from,
      to: storage.migrations[database].to,
    });
  }
  const stop = () => {
    server.shutdown().then(() => {
      storage.close();
      Deno.exit(0);
    });
  };
  Deno.addSignalListener("SIGTERM", stop);
  Deno.addSignalListener("SIGINT", stop);
}

if (import.meta.main) main();
