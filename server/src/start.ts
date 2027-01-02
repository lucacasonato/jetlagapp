import { type Clock, systemClock } from "@jetlag/time";
import { AccountData, type Auth, CiAuth } from "./auth/mod.ts";
import {
  type DeadlineSource,
  DeployState,
  type DrainHooks,
  type DrainOptions,
  drainServer,
} from "./deploy/mod.ts";
import {
  BundleService,
  BundleStore,
  type FrozenRollout,
  SqliteHealthStore,
} from "./bundles/mod.ts";
import type { Config } from "./config.ts";
import type { GameApi } from "./game/api.ts";
import { exportViewerStreams } from "./game/export-streams.ts";
import type { AdminGamesService } from "./game/admin.ts";
import type { BlobStore } from "./drivers/blob.ts";
import type { LocationUplinkService } from "./api/context.ts";
import type { Storage } from "./db/mod.ts";
import { DevRoutes } from "./dev.ts";
import { createClock, createDrivers, type Drivers } from "./drivers/mod.ts";
import { S3ObjectStorage } from "./drivers/s3.ts";
import type { SimTime } from "./game/time-source.ts";
import { JobRunner } from "./jobs/runner.ts";
import { Logger } from "./log.ts";
import { MapBuilds } from "./maps/builds.ts";
import { JobQueue } from "./media/jobs.ts";
import { MediaProcessor } from "./media/processor.ts";
import { type BuildProgress, createMaps } from "./maps/mod.ts";
import { PollLoop } from "./media/loop.ts";
import { MediaRetention } from "./media/retention.ts";
import { FeedReads, StreamMediaAudience } from "./feed/read.ts";
import { FeedService } from "./feed/service.ts";
import type { AnnotationService } from "./annotations/mod.ts";
import type { NotificationApi } from "./push/api.ts";
import type { FeedGames } from "./feed/service.ts";
import { MediaService } from "./media/service.ts";
import { MediaStore } from "./media/store.ts";
import { MediaWorkerClient } from "./media/worker-client.ts";
import { PipelineClient } from "./maps/pipeline-client.ts";
import { PlaceSearch } from "./maps/places.ts";
import { RegionFinder } from "./maps/regions.ts";
import { MirrorRegionFinder } from "./maps/mirror-regions.ts";
import type { RealtimeGateway, StreamCatchup } from "./realtime/mod.ts";
import type { RoomService } from "./rooms/mod.ts";
import type { MembershipLookup } from "./realtime/viewers.ts";
import { createApp } from "./server.ts";
import {
  ErrorTelemetry,
  JsSymbolicator,
  SqliteClientErrorStore,
} from "./telemetry/mod.ts";
import { SqliteIdempotencyStore } from "./api/idempotency-sqlite.ts";
import { purgeAdminAudit, purgeSecurityAudit } from "./auth/audit.ts";
import { PushOutbox } from "./push/outbox.ts";
import { type Scheduler, SystemScheduler } from "./game/scheduler.ts";
import { type Sweep, Sweeper } from "./jobs/sweeper.ts";
import type { App, ReadinessCheck } from "./server.ts";

/**
 * The sweeps `startServer` runs, by name: the retention sweeps (05 §13 P1, P4),
 * the release-health counts, and the symbolication of new error fingerprints
 * (05 §9.4).
 */
export type SweepName =
  | "securityAudit"
  | "adminAudit"
  | "clientErrors"
  | "idempotency"
  | "pushOutbox"
  | "bundleHealth"
  | "symbolicate";

/** Finished push rows are kept this long past their `not_after`, then pruned. */
const PUSH_OUTBOX_GRACE = Temporal.Duration.from({ hours: 24 });

/** How often each sweep runs when `startServer` is not told otherwise. */
export const DEFAULT_SWEEP_EVERY: Readonly<
  Record<SweepName, Temporal.Duration>
> = {
  securityAudit: Temporal.Duration.from({ hours: 6 }),
  adminAudit: Temporal.Duration.from({ hours: 6 }),
  clientErrors: Temporal.Duration.from({ hours: 6 }),
  idempotency: Temporal.Duration.from({ minutes: 15 }),
  pushOutbox: Temporal.Duration.from({ hours: 1 }),
  bundleHealth: Temporal.Duration.from({ minutes: 15 }),
  symbolicate: Temporal.Duration.from({ minutes: 5 }),
};

/** Fingerprints one symbolication sweep resolves at most. */
const SYMBOLICATE_BATCH = 50;

export interface RunningServer {
  app: App;
  drivers: Drivers;
  logger: Logger;
  port: number;
  /** The announced deploy and the last measured outage. */
  deploy: DeployState;
  /**
   * The drain of 05 §10.4: refuse writes, quiesce the games, send `drain` on
   * every socket, close them, stop the HTTP server, close the databases.
   */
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
    /** Runs the retention sweeps. Defaults to timers on `clock`. */
    scheduler?: Scheduler;
    /** Overrides of `DEFAULT_SWEEP_EVERY`. */
    sweepEvery?: Partial<Record<SweepName, Temporal.Duration>>;
    /** The databases. With `S3_*` set, they back the media routes. */
    storage?: Storage;
    /** The realtime gateway and HTTP catch-up (05 §4.4). Without them `/v1/ws` does not exist. */
    realtime?: { gateway: RealtimeGateway; catchup: StreamCatchup };
    /** Rooms and invites. Without it their routes answer 503. */
    rooms?: RoomService;
    /**
     * Feed and chat (03 §6). Needs the games on the play machine and the
     * roster lookup, so it comes with the game runtime (SRV-13). With it, the
     * feed routes work, chat files follow their message and `media.ready` is
     * sent when the worker finishes a file.
     */
    feed?: { games: FeedGames; members: MembershipLookup };
    /** Drivers that were built already (the game services need the push provider). */
    drivers?: Drivers;
    /** `GET /view` and `POST /intents` of games. Without it those routes answer 503. */
    games?: GameApi;
    /** Seekers' map annotations. Without it those routes answer 503. */
    annotations?: AnnotationService;
    /** Notification settings and the test push. Without it those routes answer 503. */
    notifications?: NotificationApi;
    /** `POST /locations`: the HTTP side of the position uplink. */
    locations?: LocationUplinkService;
    /** The game replay reads of the admin CLI. Without it those routes answer 503. */
    adminGames?: AdminGamesService;
    /**
     * The `maps` bucket, where the map pipeline publishes versions. Defaults
     * to `BLOB`, which only suits local runs.
     */
    mapsStore?: BlobStore;
    /** Moves the sim clock through `/internal/dev/clock`. Only with `CLOCK=sim`. */
    sim?: SimTime;
    sink?: (line: string) => void;
    /**
     * Accounts and sessions, built on the same clock and database as the
     * rest. A function gets the drivers (the mailer) the server built.
     */
    auth?: Auth | ((drivers: Drivers, logger: Logger) => Auth);
    /** CI credentials. Defaults to one on the databases, trusting `config.ciOidc`. */
    ci?: CiAuth;
    /**
     * Called after a bundle's rollout was frozen. The game stack tells the
     * admins who can resume it (`stack.ts`).
     */
    onBundleFrozen?: (frozen: FrozenRollout) => void;
    /** The games the deploy gate looks at, and what the drain does to them. */
    deploy?: {
      games(): Iterable<DeadlineSource>;
      hooks?: DrainHooks;
      drain?: DrainOptions;
    };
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
  const drivers = options.drivers ?? createDrivers(config, clock, logger);
  const pipelineBuilds = config.mapPipeline
    ? new MapBuilds({ client: new PipelineClient(config.mapPipeline), logger })
    : undefined;
  const caCert = config.s3?.caFile === undefined
    ? undefined
    : Deno.readTextFileSync(config.s3.caFile);
  // The stub routes are for local runs and tests only (see `AppOptions.mapBuilds`).
  const mapBuilds = config.appEnv === "local" || config.appEnv === "test"
    ? pipelineBuilds
    : undefined;
  // Maps, drafts and versions. Builds and publishing also need the pipeline.
  // The author of a build hears its progress on their sockets (`mapBuild`).
  const maps = options.storage && createMaps({
    db: options.storage.main,
    clock,
    logger,
    // Versions are read and signed from the maps bucket without the pipeline.
    store: options.mapsStore ?? drivers.blob,
    production: config.appEnv === "production",
    // A build's region comes from its border: our OSM mirror's manifest in
    // the maps bucket. Geofabrik's index only behind the fallback flag, while
    // the bucket has no mirror yet.
    regions: new MirrorRegionFinder({
      store: options.mapsStore ?? drivers.blob,
      fallback: config.geofabrikFallback
        ? new RegionFinder({
          ...(config.geofabrikUrl === undefined
            ? {}
            : { url: config.geofabrikUrl }),
          onRefused: (refusal) => logger.warn("map.geofabrik.refused", refusal),
        })
        : undefined,
    }),
    extractCapBytes: config.mapExtractCapBytes,
    // The border step's place search: Nominatim, from here, never the client.
    ...(config.placeSearchUrl !== undefined && {
      places: new PlaceSearch({ url: config.placeSearchUrl }),
    }),
    ...(pipelineBuilds && options.rooms &&
      {
        builds: pipelineBuilds,
        rooms: options.rooms,
        ...(options.realtime && {
          progress: (userId: string, progress: BuildProgress) =>
            options.realtime!.gateway.publishToUser(userId, {
              t: "mapBuild",
              mapId: progress.mapId,
              buildId: progress.buildId,
              seq: progress.seq,
              at: progress.at.toString({ fractionalSecondDigits: 3 }),
              event: progress.event,
            }),
        }),
      }),
  });
  // Rooms ask the library whether a version may be pinned.
  if (maps) options.rooms?.attachMaps(maps.library);
  const mapsSweep = maps && new PollLoop(
    async () => {
      maps.sweep();
      await maps.collectBlobs?.();
      return false;
    },
    {
      idle: Temporal.Duration.from({ hours: 1 }),
      onError: (error) =>
        logger.error("map.sweep_failed", {
          errorName: error instanceof Error ? error.name : "unknown",
        }),
    },
  );
  mapsSweep?.start();
  // The bucket server checks a signature against its own, real time. A sim
  // clock (local and e2e runs) that has moved ahead would sign URLs from the
  // future, which the bucket refuses, so media URLs are signed in real time.
  const s3 = config.s3 !== undefined && options.storage !== undefined
    ? new S3ObjectStorage({
      ...config.s3,
      ...(caCert === undefined ? {} : { caCert }),
    }, config.drivers.clock === "sim" ? systemClock : clock)
    : undefined;
  // Signed web bundles for live updates (05 §1.5), in their own bucket.
  const bundleStorage = config.bundles !== undefined && options.storage
    ? new S3ObjectStorage({
      ...config.bundles.s3,
      ...(caCert === undefined ? {} : { caCert }),
    }, clock)
    : undefined;
  const bundles = options.storage && new BundleService({
    store: new BundleStore(options.storage.main),
    storage: bundleStorage,
    clock,
    logger,
    publicKey: config.bundles?.publicKey,
    // Release health survives a restart (`ephemeral.db`).
    healthStore: new SqliteHealthStore(options.storage.ephemeral),
    ...(options.onBundleFrozen && { onFrozen: options.onBundleFrozen }),
  });
  const mediaStore = options.storage && new MediaStore(options.storage.main);
  const media = s3 && mediaStore
    ? new MediaService({
      storage: s3,
      store: mediaStore,
      clock,
      // Game files are as visible as the event that names them. Without the
      // realtime side nobody can be shown to belong to a game, so only the
      // owner sees a file (fail closed).
      ...(options.realtime && {
        audience: new StreamMediaAudience(
          options.storage!.main,
          (gameId, userId) =>
            options.realtime!.catchup.streamsOf(gameId, userId),
        ),
      }),
    })
    : undefined;
  const feed = options.feed && media && mediaStore && options.storage
    ? new FeedService({
      games: options.feed.games,
      members: options.feed.members,
      reads: new FeedReads(options.storage.main),
      clock,
      media: { service: media, store: mediaStore },
    })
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
      onReady: (file) => {
        feed?.mediaReady(file.id).catch((error) =>
          logger.warn("feed.media_ready_failed", {
            mediaId: file.id,
            errorName: error instanceof Error ? error.name : "unknown",
          })
        );
      },
    })
    : undefined;
  const localOnly = config.appEnv === "local" || config.appEnv === "test";
  const mediaRetention = s3 && mediaStore
    ? new MediaRetention({ store: mediaStore, storage: s3, clock, logger })
    : undefined;
  mediaProcessor?.start();
  mediaRetention?.start();
  const deployState = new DeployState();
  // Account deletion and export need the databases and the sessions. Their
  // files live in the bucket: without one, only accounts without files can be
  // deleted and exports are off.
  const bucketHttp = caCert === undefined
    ? undefined
    : Deno.createHttpClient({ caCerts: [caCert] });
  const auth = typeof options.auth === "function"
    ? options.auth(drivers, logger)
    : options.auth;
  let jobs: JobRunner | undefined;
  let accountData: AccountData | undefined;
  if (options.storage !== undefined && auth !== undefined) {
    accountData = new AccountData({
      main: options.storage.main,
      ephemeral: options.storage.ephemeral,
      clock,
      sessions: auth.sessions,
      mailer: drivers.mailer,
      storage: s3,
      logger,
      identity: drivers.identity,
      tokenKey: config.auth?.secret,
      ...(options.rooms && {
        leaveLobbies: (userId: string) => options.rooms!.leaveLobbies(userId),
      }),
      viewerStreams: exportViewerStreams(options.storage.main),
      tempDir: `${config.dataDir}/tmp`,
      ...(bucketHttp && {
        fetch: (input: string | URL | Request, init?: RequestInit) =>
          fetch(input, { ...init, client: bucketHttp } as RequestInit),
      }),
    });
    jobs = new JobRunner({ db: options.storage.main, clock, logger });
    accountData.register(jobs);
    // TODO(SRV-07b): the media worker's `media.process` handler joins this runner.
    jobs.start();
  }
  // Results of mutations, client errors and the security audit live in
  // SQLite. Each has a retention that a sweep enforces. The location purge
  // runs from the game stack (`stack.ts`), media from `MediaRetention`.
  const idempotency = options.storage &&
    new SqliteIdempotencyStore(options.storage.ephemeral);
  const errors = options.storage && new ErrorTelemetry({
    clock,
    logger,
    store: new SqliteClientErrorStore(options.storage.ephemeral),
    // TODO(SRV-07a): the separate `symbols` bucket. Until the S3 driver exists
    // the maps are read from the one blob store.
    symbolicator: new JsSymbolicator(drivers.blob),
  });
  const every = { ...DEFAULT_SWEEP_EVERY, ...options.sweepEvery };
  const sweeps: Sweep[] = [];
  if (options.storage && idempotency && errors) {
    const main = options.storage.main;
    const pushOutbox = new PushOutbox(options.storage.ephemeral);
    sweeps.push(
      {
        name: "security_audit",
        every: every.securityAudit,
        run: () => purgeSecurityAudit(main, clock.now()),
      },
      {
        name: "admin_audit",
        every: every.adminAudit,
        run: () => purgeAdminAudit(main, clock.now()),
      },
      {
        name: "client_errors",
        every: every.clientErrors,
        run: () => errors.purge(),
      },
      {
        name: "idempotency_keys",
        every: every.idempotency,
        run: () => idempotency.purge(clock.now()),
      },
      {
        name: "push_outbox",
        every: every.pushOutbox,
        run: () => pushOutbox.prune(clock.now().subtract(PUSH_OUTBOX_GRACE)),
      },
      ...(bundles
        ? [{
          name: "bundle_health",
          every: every.bundleHealth,
          run: () => bundles.purgeHealth(),
        }]
        : []),
      {
        // New fingerprints get readable stacks without an admin opening them.
        name: "symbolicate_errors",
        every: every.symbolicate,
        run: () => errors.symbolicatePending(SYMBOLICATE_BATCH),
      },
    );
  }
  const sweeper = new Sweeper({
    clock,
    scheduler: options.scheduler ?? new SystemScheduler(clock),
    logger,
    sweeps,
  });
  sweeper.start();
  const app = createApp({
    logger,
    deploy: {
      state: deployState,
      games: options.deploy?.games ?? (() => []),
    },
    // Without the databases there is nowhere to audit the deploy and release
    // routes, so they answer 503.
    ...(options.ci !== undefined
      ? { ci: options.ci }
      : options.storage === undefined
      ? {}
      : {
        ci: new CiAuth({
          db: options.storage.main,
          clock,
          logger,
          config: config.ciOidc,
        }),
      }),
    readiness: options.readiness,
    cors: { webOrigins: config.auth?.webOrigins ?? [] },
    mapBuilds,
    ...(options.realtime === undefined ? {} : { realtime: options.realtime }),
    dev: localOnly
      ? new DevRoutes({ clock, sim: options.sim, maps: options.mapsStore })
      : undefined,
    // Without a database the app keeps errors in memory and resolves stacks
    // from the same store.
    symbols: drivers.blob,
    api: {
      clock,
      ...(idempotency && { idempotency }),
      ...(errors && { errors }),
      trustedProxyHops: config.trustedProxyHops,
      // Config refuses it outside local and test runs; this checks again.
      ...(localOnly && config.e2eRateLimitBypass !== undefined && {
        e2eRateLimitBypass: config.e2eRateLimitBypass,
      }),
      ...(media && { media }),
      ...(bundles && { bundles }),
      ...(accountData && { accountData }),
      ...(options.rooms && { rooms: options.rooms }),
      ...(maps && { maps }),
      ...(feed && { feed }),
      ...(options.games && { games: options.games }),
      ...(options.annotations && { annotations: options.annotations }),
      ...(options.notifications && { notifications: options.notifications }),
      ...(options.locations && { locations: options.locations }),
      ...(options.adminGames && { adminGames: options.adminGames }),
    },
    ...(auth === undefined ? {} : { auth }),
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
    deploy: deployState,
    async shutdown() {
      await drainServer({
        app,
        gateway: options.realtime?.gateway,
        state: deployState,
        logger,
        hooks: {
          ...options.deploy?.hooks,
          // The media jobs use the database, so they stop before it closes.
          finish: async () => {
            await mediaProcessor?.stop();
            await mediaRetention?.stop();
            await sweeper.stop();
            await jobs?.stop();
            await mapsSweep?.stop();
            await options.deploy?.hooks?.finish?.();
          },
        },
        stopHttp: () => server.shutdown(),
        options: options.deploy?.drain,
      });
      s3?.close();
      bundleStorage?.close();
      bucketHttp?.close();
      logger.info("server.stopped");
    },
  };
}
