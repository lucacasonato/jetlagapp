import type { Clock } from "@jetlag/time";
import type { Auth } from "./auth/mod.ts";
import type { Config } from "./config.ts";
import type { Storage } from "./db/mod.ts";
import { DevRoutes } from "./dev.ts";
import { createClock, createDrivers, type Drivers } from "./drivers/mod.ts";
import { S3ObjectStorage } from "./drivers/s3.ts";
import type { SimTime } from "./game/time-source.ts";
import { Logger } from "./log.ts";
import { MapBuilds } from "./maps/builds.ts";
import { JobQueue } from "./media/jobs.ts";
import { MediaProcessor } from "./media/processor.ts";
import { MediaRetention } from "./media/retention.ts";
import { MediaService } from "./media/service.ts";
import { MediaStore } from "./media/store.ts";
import { MediaWorkerClient } from "./media/worker-client.ts";
import { PipelineClient } from "./maps/pipeline-client.ts";
import type { RealtimeGateway, StreamCatchup } from "./realtime/mod.ts";
import { createApp } from "./server.ts";
import type { App, ReadinessCheck } from "./server.ts";

export interface RunningServer {
  app: App;
  drivers: Drivers;
  logger: Logger;
  port: number;
  /** Starts draining, then stops accepting connections and waits for requests to finish. */
  shutdown(): Promise<void>;
}

/**
 * Wires the drivers, logger and app from a validated config and starts
 * listening. Config problems are caught earlier, in `parseConfig`. With
 * `config.tls` set it serves HTTPS (the local stack uses mkcert certificates).
 */
export function startServer(
  config: Config,
  options: {
    readiness?: readonly ReadinessCheck[];
    /** The clock the game runtime uses. Defaults to one built from the config. */
    clock?: Clock;
    /** The databases. With `S3_*` set, they back the media routes. */
    storage?: Storage;
    /** The realtime gateway and HTTP catch-up (05 §4.4). Without them `/v1/ws` does not exist. */
    realtime?: { gateway: RealtimeGateway; catchup: StreamCatchup };
    /** Moves the sim clock through `/internal/dev/clock`. Only with `CLOCK=sim`. */
    sim?: SimTime;
    sink?: (line: string) => void;
    /**
     * Accounts and sessions, built on the same clock and database as the
     * rest. A function gets the drivers (the mailer) the server built.
     */
    auth?: Auth | ((drivers: Drivers, logger: Logger) => Auth);
  } = {},
): RunningServer {
  const clock = options.clock ?? createClock(config);
  const logger = new Logger({
    clock,
    level: config.logLevel,
    sink: options.sink,
  });
  logger.info("server.starting", {
    appEnv: config.appEnv,
    drivers: config.drivers,
    otelEnabled: config.otelEnabled,
  });
  const drivers = createDrivers(config, clock);
  // The stub routes are for local runs and tests only (see `AppOptions.mapBuilds`).
  const mapBuilds = config.mapPipeline &&
      (config.appEnv === "local" || config.appEnv === "test")
    ? new MapBuilds({ client: new PipelineClient(config.mapPipeline), logger })
    : undefined;
  const s3 = config.s3 !== undefined && options.storage !== undefined
    ? new S3ObjectStorage({
      ...config.s3,
      ...(config.s3.caFile === undefined
        ? {}
        : { caCert: Deno.readTextFileSync(config.s3.caFile) }),
    }, clock)
    : undefined;
  const mediaStore = options.storage && new MediaStore(options.storage.main);
  const media = s3 && mediaStore
    ? new MediaService({ storage: s3, store: mediaStore, clock })
    : undefined;
  // Uploaded files go to the media worker, and files past their deadline are
  // deleted (05 §3.4). Both run in this process; the CPU work does not.
  const mediaProcessor = s3 && mediaStore && options.storage &&
      config.mediaWorker
    ? new MediaProcessor({
      store: mediaStore,
      queue: new JobQueue(options.storage.main),
      worker: new MediaWorkerClient(config.mediaWorker),
      storage: s3,
      clock,
      logger,
    })
    : undefined;
  const localOnly = config.appEnv === "local" || config.appEnv === "test";
  const mediaRetention = s3 && mediaStore
    ? new MediaRetention({ store: mediaStore, storage: s3, clock, logger })
    : undefined;
  mediaProcessor?.start();
  mediaRetention?.start();
  const app = createApp({
    logger,
    readiness: options.readiness,
    mapBuilds,
    ...(options.realtime === undefined ? {} : { realtime: options.realtime }),
    dev: localOnly ? new DevRoutes({ clock, sim: options.sim }) : undefined,
    api: {
      clock,
      trustedProxyHops: config.trustedProxyHops,
      ...(media && { media }),
    },
    ...(options.auth === undefined ? {} : {
      auth: typeof options.auth === "function"
        ? options.auth(drivers, logger)
        : options.auth,
    }),
  });

  const tls = config.tls && {
    cert: Deno.readTextFileSync(config.tls.certFile),
    key: Deno.readTextFileSync(config.tls.keyFile),
  };
  const server = Deno.serve({
    hostname: config.host,
    port: config.port,
    ...tls,
    onListen: (addr) => {
      logger.info("server.listening", {
        host: addr.hostname,
        port: addr.port,
      });
    },
  }, app.handler);

  return {
    app,
    drivers,
    logger,
    port: server.addr.port,
    async shutdown() {
      logger.info("server.draining");
      // Sockets are told to drain, then closed: they would hold the shutdown open.
      // TODO(PLAT-06): the quiet-window and `reconnectAfter` sequence of 05 §10.4.
      app.startDraining();
      options.realtime?.gateway.shutdown();
      await server.shutdown();
      await mediaProcessor?.stop();
      await mediaRetention?.stop();
      s3?.close();
      logger.info("server.stopped");
    },
  };
}
