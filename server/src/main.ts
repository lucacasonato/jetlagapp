import { createAuth } from "./auth/mod.ts";
import { ConfigError, parseConfig } from "./config.ts";
import {
  durationToDb,
  MigrationError,
  openStorage,
  storageReadiness,
} from "./db/mod.ts";
import type { Storage } from "./db/mod.ts";
import { createTimeSource, gameDefinition, GameRuntime } from "./game/mod.ts";
import { Logger } from "./log.ts";
import {
  RealtimeGateway,
  rejectingVerifier,
  runtimeDirectory,
  StreamCatchup,
  StreamStore,
} from "./realtime/mod.ts";
import { startEventLoopMonitor } from "./metrics.ts";
import { startServer } from "./start.ts";

async function main(): Promise<void> {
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

  // Games load and overdue timers fire before the server listens, so
  // `/readyz` only answers once the boot is done (05 §10.4).
  const logger = new Logger({
    clock: { now: () => time.clock.now() },
    level: config.logLevel,
  });
  const time = createTimeSource(config, (deviation) => {
    logger.warn("clock.jump", { deviation: durationToDb(deviation) });
  });
  const games = new GameRuntime({
    storage,
    clock: time.clock,
    scheduler: time.scheduler,
    logger,
    definition: gameDefinition(() => {
      // TODO(SRV-06): read the frozen room config when the room starts a game.
      throw new Error("game.config_unavailable");
    }),
  });
  await games.start();

  const streams = new StreamStore(storage.main);
  const directory = runtimeDirectory(games, (state) => state);
  // TODO(SRV-06): `room_members` maps users to memberships.
  const members = { membershipOf: () => undefined };
  const gateway = new RealtimeGateway({
    clock: time.clock,
    scheduler: time.scheduler,
    // TODO(AUTH-01): the verifier over access tokens and `sessions`.
    sessions: rejectingVerifier,
    games: directory,
    members,
    streams,
    logger,
  });
  const server = startServer(config, {
    readiness: storageReadiness(storage),
    clock: time.clock,
    storage,
    realtime: {
      gateway,
      catchup: new StreamCatchup({ games: directory, members, streams }),
    },
    ...(time.sim ? { sim: time.sim } : {}),
    auth: (drivers, serverLogger) =>
      createAuth({
        db: storage.main,
        clock: time.clock,
        logger: serverLogger,
        identity: drivers.identity,
        ...(config.auth && {
          signIn: { mailer: drivers.mailer, config: config.auth },
        }),
      }),
  });
  for (const database of ["main", "ephemeral"] as const) {
    server.logger.info("db.migrated", {
      database,
      from: storage.migrations[database].from,
      to: storage.migrations[database].to,
    });
  }
  startEventLoopMonitor();
  const stop = () => {
    server.shutdown().then(() => games.stop()).then(() => {
      storage.close();
      Deno.exit(0);
    });
  };
  Deno.addSignalListener("SIGTERM", stop);
  Deno.addSignalListener("SIGINT", stop);
}

if (import.meta.main) await main();
