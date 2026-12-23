import { runAdminOps } from "./admin-ops.ts";
import { createAuth, EntitlementService } from "./auth/mod.ts";
import { ConfigError, parseConfig } from "./config.ts";
import {
  durationToDb,
  MigrationError,
  openStorage,
  storageReadiness,
} from "./db/mod.ts";
import type { Storage } from "./db/mod.ts";
import { createTimeSource, gameDefinition, GameRuntime } from "./game/mod.ts";
import { checkpointAndClose, recordBootOutage } from "./deploy/mod.ts";
import { Logger } from "./log.ts";
import {
  RealtimeGateway,
  rejectingVerifier,
  runtimeDirectory,
  StreamCatchup,
  StreamStore,
} from "./realtime/mod.ts";
import { startEventLoopMonitor } from "./metrics.ts";
import { gameConfigOf, RoomService, runtimeStarter } from "./rooms/mod.ts";
import { startServer } from "./start.ts";

async function main(): Promise<void> {
  // `jetlag-server admin ...` is the operator's tool, not the server.
  if (Deno.args[0] === "admin") {
    Deno.exit(
      await runAdminOps(Deno.args.slice(1), {
        env: (name) => Deno.env.get(name),
        out: (line) => console.log(line),
        err: (line) => console.error(line),
      }),
    );
  }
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
    definition: gameDefinition(gameConfigOf(storage.main)),
  });
  const boot = await games.start();
  // TODO(SRV-13): pass `api.adminGames` (`AdminGames` over `games.loaded`, the
  // geo engine and the seed decryption) so the admin CLI can replay games.

  // Rooms need `AUTH_SECRET` for invite hashes and the seed seal, and a web
  // origin for invite links. Without them the room routes answer 503.
  const rooms = config.auth === undefined ? undefined : new RoomService({
    db: storage.main,
    clock: time.clock,
    logger,
    secret: config.auth.secret,
    linkOrigin: config.auth.webOrigins[0]!,
    entitlements: new EntitlementService({
      db: storage.main,
      clock: time.clock,
    }),
    games: runtimeStarter(games),
    maxPlayers: config.maxRoomPlayers,
  });
  // A start that died between the game row and `GameStarted` finishes now.
  await rooms?.resumeStarts();

  const streams = new StreamStore(storage.main);
  const directory = runtimeDirectory(games, (state) => state);
  const members = rooms ?? { membershipOf: () => undefined };
  // TODO(SRV-13): the feed (`FeedService`, server/src/feed) needs a runtime on
  // the play machine. Wire it with `runtimeFeedGames` and pass
  // `feed: { games, members }` to `startServer`; until then the feed routes
  // answer 503.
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
    ...(rooms && { rooms }),
    deploy: {
      games: () => games.loaded.values(),
      hooks: {
        // The last heartbeat is written here, so the outage window starts
        // when writes are refused (05 §10.4).
        quiesce: () => games.stop(),
        finish: () => checkpointAndClose(storage, logger),
      },
    },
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
        ...(config.unlock && { unlock: config.unlock }),
        ...(config.auth && {
          signIn: { mailer: drivers.mailer, config: config.auth },
        }),
      }),
  });
  if (config.unlock === undefined) {
    server.logger.warn("unlock.disabled", { reason: "no_peppers" });
  }
  for (const database of ["main", "ephemeral"] as const) {
    server.logger.info("db.migrated", {
      database,
      from: storage.migrations[database].from,
      to: storage.migrations[database].to,
    });
  }
  recordBootOutage({
    window: boot.window,
    readyAt: time.clock.now(),
    state: server.deploy,
    logger: server.logger,
  });
  startEventLoopMonitor();
  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    // Railway kills the process `drainSeconds` after SIGTERM. Exit before
    // that, so Litestream still gets to send its last sync (05 §10.4).
    const limit = Math.max(5, config.drainSeconds - 8) * 1000;
    const watchdog = setTimeout(() => {
      server.logger.error("server.drain_timeout");
      Deno.exit(1);
    }, limit);
    Deno.unrefTimer(watchdog);
    server.shutdown().then(() => Deno.exit(0), () => Deno.exit(1));
  };
  Deno.addSignalListener("SIGTERM", stop);
  Deno.addSignalListener("SIGINT", stop);
}

if (import.meta.main) await main();
