// Everything that runs games, wired together (05 §2.3): the play machine in
// one actor per game, the realtime gateway on real sessions and room
// membership, the location pipeline, push with the foreground check, the feed,
// the geo engine on the maps bucket, and the admin reads of the replay CLI.
//
// `main.ts` builds this with the process config. Tests build the same thing
// with a sim clock and fakes for what is outside (the object stores, the push
// provider), so what they exercise is what runs.
import { DEFAULT_POSITION_RETENTION_DAYS } from "@jetlag/api";
import type {
  GeoFix,
  Id,
  MembershipId,
  PinnedFix,
  PlayEvent,
  PlayIntent,
  PlayState,
} from "@jetlag/rules";
import type { FrozenRollout } from "./bundles/mod.ts";
import { createAuth, EntitlementService, sessionVerifier } from "./auth/mod.ts";
import type { Auth } from "./auth/mod.ts";
import type { Config } from "./config.ts";
import type { Storage } from "./db/mod.ts";
import { createDrivers, type Drivers } from "./drivers/mod.ts";
import { type BlobStore, canPresign } from "./drivers/blob.ts";
import { DevPresignedStore } from "./maps/dev-access.ts";
import { S3BlobStore } from "./drivers/s3-blob.ts";
import { S3ObjectStorage } from "./drivers/s3.ts";
import { AnnotationService } from "./annotations/mod.ts";
import { AdminGames } from "./game/admin.ts";
import { runtimeGameEnder } from "./game/admin-end.ts";
import { GameApi, runtimePlayGames } from "./game/api.ts";
import { type BootReport, GameRuntime } from "./game/runtime.ts";
import type { TimeSource } from "./game/time-source.ts";
import {
  foldMachine,
  initialPlayStateOf,
  PlayDefinitions,
} from "./game/play-games.ts";
import { playDefinition, revealsOf } from "./game/play.ts";
import { SystemChecks } from "./game/system-checks.ts";
import { MediaStore } from "./media/store.ts";
import { decodeSettings } from "./rooms/settings.ts";
import {
  type ExtrasLoader,
  GeoEngine,
  GeoMaps,
  SqliteReplayLog,
} from "./geo/mod.ts";
import {
  factsOfPlay,
  LocationRetention,
  LocationService,
  locationUplink,
  runtimeLocationGames,
} from "./location/mod.ts";
import type { Logger } from "./log.ts";
import { PushService } from "./push/mod.ts";
import { type NotificationApi, notificationApi } from "./push/api.ts";
import { NotificationSettingsStore } from "./push/settings.ts";
import {
  type GatewayOptions,
  RealtimeGateway,
  runtimeDirectory,
  StreamCatchup,
  StreamStore,
} from "./realtime/mod.ts";
import { openSeed, RoomService, runtimeStarter } from "./rooms/mod.ts";
import type { LocationUplinkService } from "./api/context.ts";
import type { AdminGamesService } from "./game/admin.ts";
import type { FeedGames } from "./feed/service.ts";
import type { MembershipLookup } from "./realtime/viewers.ts";

export interface StackOptions {
  config: Config;
  storage: Storage;
  time: TimeSource;
  logger: Logger;
  /** Built from the config when left out. */
  drivers?: Drivers;
  /**
   * Where map versions are read from. Defaults to the `maps` bucket of the
   * config, else the `BLOB` store.
   */
  mapsStore?: BlobStore;
  /** Replaces the loader of the layer files, streets and DEM (tests). */
  geoExtras?: ExtrasLoader;
  /** Gateway timings (tests that move the sim clock by minutes). */
  gateway?: Pick<GatewayOptions, "heartbeat" | "reauthLead" | "ackTimeout">;
}

/** The games of this process and the services around them. */
export interface Stack {
  games: GameRuntime<PlayState, PlayIntent, PlayEvent>;
  /** What `games.start()` found: how many games, and the outage it covered. */
  boot: BootReport;
  drivers: Drivers;
  auth: Auth;
  /** Without `AUTH_SECRET` there are no rooms. */
  rooms: RoomService | undefined;
  gateway: RealtimeGateway;
  catchup: StreamCatchup;
  locations: LocationService;
  push: PushService;
  mapsStore: BlobStore;
  geo: GeoEngine;
  /** The end-game and asserted-answer checks that follow a position. */
  checks: SystemChecks;
  /** What `startServer` takes besides the config and the readiness checks. */
  server: {
    drivers: Drivers;
    auth: Auth;
    rooms?: RoomService;
    realtime: { gateway: RealtimeGateway; catchup: StreamCatchup };
    feed: { games: FeedGames; members: MembershipLookup };
    games: GameApi;
    annotations: AnnotationService;
    notifications: NotificationApi;
    locations: LocationUplinkService;
    adminGames: AdminGamesService;
    mapsStore: BlobStore;
    /** Tells the admins who can resume a frozen live-update rollout. */
    onBundleFrozen: (frozen: FrozenRollout) => void;
  };
  /** Stops what `start` started. The runtime is stopped by the drain. */
  stop(): void;
}

/** How long the room keeps the raw positions after its game ended (05 §8.2). */
function retentionOf(
  main: Storage["main"],
  gameId: string,
): Temporal.Duration {
  const row = main.prepare("SELECT settings_json FROM rooms WHERE id = ?").get(
    gameId,
  ) as { settings_json: string } | undefined;
  const days = row === undefined
    ? DEFAULT_POSITION_RETENTION_DAYS
    : decodeSettings(row.settings_json).positionRetentionDays;
  return Temporal.Duration.from({ hours: days * 24 });
}

export async function buildStack(options: StackOptions): Promise<Stack> {
  const { config, storage, time, logger } = options;
  const { clock, scheduler } = time;
  const main = storage.main;
  const drivers = options.drivers ?? createDrivers(config, clock, logger);

  const auth = createAuth({
    db: main,
    clock,
    logger,
    identity: drivers.identity,
    ...(config.unlock && { unlock: config.unlock }),
    ...(config.auth && {
      signIn: {
        mailer: drivers.mailer,
        config: config.auth,
        attestation: drivers.attestation,
      },
      scopedSecret: config.auth.secret,
    }),
  });

  // Map versions the pipeline published. Railway gives each bucket its own
  // credentials, so the maps bucket has its own variables.
  // The local stack keeps maps in the file store, which cannot sign links;
  // the api serves them itself there (`maps/dev-access.ts`).
  const unsignedMaps = config.appEnv === "local" && !canPresign(drivers.blob)
    ? new DevPresignedStore(drivers.blob, clock)
    : drivers.blob;
  const mapsStore = options.mapsStore ??
    (config.mapsS3 === undefined ? unsignedMaps : new S3BlobStore(
      new S3ObjectStorage({
        ...config.mapsS3,
        ...(config.s3?.caFile === undefined
          ? {}
          : { caCert: Deno.readTextFileSync(config.s3.caFile) }),
      }, clock),
    ));
  const geo = new GeoEngine({
    maps: new GeoMaps({
      store: mapsStore,
      logger,
      ...(options.geoExtras === undefined ? {} : { extras: options.geoExtras }),
    }),
    replay: new SqliteReplayLog(main),
    logger,
  });

  // The pieces below refer to each other: the games need the seed (rooms) and
  // positions (locations), and the locations and the push need the games.
  const late: {
    rooms?: RoomService | undefined;
    locations?: LocationService;
    gateway?: RealtimeGateway;
    checks?: SystemChecks;
  } = {};
  const members: MembershipLookup = {
    membershipOf: (gameId, userId) => late.rooms?.membershipOf(gameId, userId),
  };

  const definitions = new PlayDefinitions({
    db: main,
    clock,
    logger,
    seedOf: async (gameId) => (await late.rooms?.revealSeed(gameId)) ?? null,
    geo,
    positions: () =>
      late.locations && {
        samples: (g, u, from, to) =>
          late.locations!.store.samples(g, u, from, to),
        latest: (g, u) => late.locations!.latestFix(g, u),
      },
    userOf: (gameId, membership) => late.rooms?.userOf(gameId, membership),
    // The testing intents (skip the hiding period): never in production.
    testTools: config.appEnv !== "production",
    listedDeckOrder: config.e2eListedDeckOrder === true,
  });

  const notificationSettings = new NotificationSettingsStore(main);
  const push = new PushService({
    main,
    ephemeral: storage.ephemeral,
    provider: drivers.push,
    clock,
    scheduler,
    userOf: (gameId, membership) => late.rooms?.userOf(gameId, membership),
    // What the person switched off or silenced is never queued (03 §7.4).
    settings: (userId) => notificationSettings.get(userId),
    // A device with the app open gets no push (05 §7.2).
    foreground: (deviceId) => late.gateway?.foreground(deviceId) ?? false,
    logger,
  });

  // `games` is used by closures that run once it exists.
  // deno-lint-ignore prefer-const
  let games!: GameRuntime<PlayState, PlayIntent, PlayEvent>;
  const locations = new LocationService({
    clock,
    scheduler,
    db: storage.ephemeral,
    games: runtimeLocationGames(
      { actor: (id) => games.actor(id) },
      (state) => factsOfPlay(state, revealsOf(state)),
    ),
    sink: {
      publishLocations: (gameId, byView) =>
        late.gateway?.publishLocations(gameId, byView),
      clearLocations: (gameId) => late.gateway?.clearLocations(gameId),
    },
    notify: (gameId, game, membership, notification) =>
      push.notifyMember(gameId, game, membership, notification),
    kept: (gameId, membership) => late.checks?.onFix(gameId, membership),
    // The location simulator's made-up positions: never in production.
    allowSimulated: config.appEnv !== "production",
    logger,
  });
  late.locations = locations;

  games = new GameRuntime<PlayState, PlayIntent, PlayEvent>({
    storage,
    clock,
    scheduler,
    logger,
    definition: definitions,
    onLoad: (actor) => {
      push.attach(actor, (state) => state.game);
      // The map version is let go of when the game ends.
      definitions.attach(actor);
      // Gap detection starts for every game that is loaded: in progress at
      // boot, or loaded later by a request.
      locations.watch(actor.gameId).catch(() => {});
    },
  });

  const rooms = config.auth === undefined ? undefined : new RoomService({
    db: main,
    clock,
    logger,
    secret: config.auth.secret,
    linkOrigin: config.auth.webOrigins[0]!,
    entitlements: new EntitlementService({ db: main, clock }),
    games: runtimeStarter(games),
    maxPlayers: config.maxRoomPlayers,
  });
  late.rooms = rooms;

  const streams = new StreamStore(main);
  const directory = runtimeDirectory(games, (state) => state.game);
  const gateway = new RealtimeGateway({
    clock,
    scheduler,
    sessions: sessionVerifier(auth.sessions),
    games: directory,
    members,
    streams,
    locations,
    logger,
    ...options.gateway,
  });
  late.gateway = gateway;
  // A session that ends closes its sockets (05 §4.4).
  auth.sessions.onRevoked((revoked) =>
    gateway.revokeSession(revoked.sessionId)
  );
  const catchup = new StreamCatchup({ games: directory, members, streams });

  const playGames = runtimePlayGames(games);
  const annotations = new AnnotationService({
    db: main,
    games: playGames,
    members,
    clock,
    sink: gateway,
    logger,
  });
  /** The anchor's newest sample with its accuracy and capture time. */
  const hiderFix = (gameId: string, state: PlayState): GeoFix | null => {
    const anchor = state.runs.at(-1)?.anchor;
    const userId = anchor == null ? undefined : rooms?.userOf(gameId, anchor);
    const fix = userId === undefined
      ? undefined
      : locations.latestFix(gameId, userId);
    return fix === undefined ? null : {
      lat: fix.lat,
      lon: fix.lng,
      accuracyM: fix.accM,
      fixAt: fix.at,
    };
  };
  const gameApi = new GameApi({
    games: playGames,
    members,
    streams,
    clock,
    logger,
    anchorFix: (gameId, state, at) => {
      const anchor = state.runs.at(-1)?.anchor;
      const userId = anchor == null ? undefined : rooms?.userOf(gameId, anchor);
      const fix = userId === undefined
        ? undefined
        : locations.usableFix(gameId, userId, at);
      return fix === undefined ? null : { lat: fix.lat, lon: fix.lng };
    },
    hiderFix,
    resumeFixes: (gameId, state) => {
      const pinned: PinnedFix[] = [];
      for (const m of state.game.config.roster.members) {
        if (m.role !== "player" || state.game.leftMembers.includes(m.id)) {
          continue;
        }
        const userId = rooms?.userOf(gameId, m.id);
        const fix = userId === undefined
          ? undefined
          : locations.latestFix(gameId, userId);
        // The id names the sample: whose it is and when it was taken.
        if (fix !== undefined) {
          pinned.push({
            membershipId: m.id as MembershipId,
            fixId: `fix_${m.id}_${fix.at.toString()}` as Id<"Fix">,
          });
        }
      }
      return pinned;
    },
    onLeft: (gameId, userId) => rooms?.leaveGame(gameId, userId),
    // Photo answers commit their files; the media routes share the table.
    media: new MediaStore(main),
  });
  const checks = new SystemChecks({
    games: playGames,
    clock,
    logger,
    endGame: (gameId, state, now) =>
      definitions.endGameReading(gameId, state, now),
    hiderFix,
  });
  late.checks = checks;

  const adminGames = new AdminGames({
    db: main,
    clock,
    definition: playDefinition(
      foldMachine(),
      (gameId) => initialPlayStateOf(main, gameId),
    ),
    machine: "play",
    ender: runtimeGameEnder(games),
    production: config.appEnv === "production",
    live: (gameId) => {
      const actor = games.loaded.get(gameId);
      return actor === undefined
        ? undefined
        : { state: actor.state, lastSeq: actor.lastSeq };
    },
    geo,
    ...(config.auth === undefined ? {} : {
      openSeed: async (stored: Uint8Array, gameId: string) =>
        (await openSeed(config.auth!.secret, gameId, stored)) ??
          new Uint8Array(),
    }),
  });

  // Games load and overdue timers fire before the server listens, so
  // `/readyz` only answers once the boot is done (05 §10.4).
  const boot = await games.start();
  // A start that died between the game row and `GameStarted` finishes now.
  await rooms?.resumeStarts();
  push.resume();

  const retention = new LocationRetention({
    main,
    store: locations.store,
    clock,
    scheduler,
    logger,
    retentionOf: (gameId) => retentionOf(main, gameId),
  });
  retention.start();

  return {
    games,
    boot,
    drivers,
    auth,
    rooms,
    gateway,
    catchup,
    locations,
    push,
    mapsStore,
    geo,
    checks,
    server: {
      drivers,
      auth,
      ...(rooms && { rooms }),
      realtime: { gateway, catchup },
      feed: { games: playGames, members },
      games: gameApi,
      annotations,
      notifications: notificationApi(notificationSettings, push),
      locations: locationUplink(locations, members),
      adminGames,
      mapsStore,
      // The admins who can resume a frozen rollout are told on their phones.
      onBundleFrozen: ({ channel, spike }: FrozenRollout) =>
        push.notifyUsers(auth.admin.userIdsWith("release"), {
          id: "bundle_frozen",
          level: "push",
          subject: `bundle_frozen:${spike.bundleId}`,
          channel: "game",
          args: { bundleId: spike.bundleId, channel },
        }),
    },
    stop() {
      retention.stop();
      locations.stop();
      push.stop();
    },
  };
}
