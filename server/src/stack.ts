// Everything that runs games, wired together (05 §2.3): the play machine in
// one actor per game, the realtime gateway on real sessions and room
// membership, the location pipeline, push with the foreground check, the feed,
// the geo engine on the maps bucket, and the admin reads of the replay CLI.
//
// `main.ts` builds this with the process config. Tests build the same thing
// with a sim clock and fakes for what is outside (the object stores, the push
// provider), so what they exercise is what runs.
import type { PlayEvent, PlayIntent, PlayState } from "@jetlag/rules";
import { createAuth, EntitlementService, sessionVerifier } from "./auth/mod.ts";
import type { Auth } from "./auth/mod.ts";
import type { Config } from "./config.ts";
import type { Storage } from "./db/mod.ts";
import { createDrivers, type Drivers } from "./drivers/mod.ts";
import type { BlobStore } from "./drivers/blob.ts";
import { S3BlobStore } from "./drivers/s3-blob.ts";
import { S3ObjectStorage } from "./drivers/s3.ts";
import { AdminGames } from "./game/admin.ts";
import { GameApi, runtimePlayGames } from "./game/api.ts";
import { type BootReport, GameRuntime } from "./game/runtime.ts";
import type { TimeSource } from "./game/time-source.ts";
import {
  foldMachine,
  initialPlayStateOf,
  PlayDefinitions,
} from "./game/play-games.ts";
import { playDefinition, revealsOf } from "./game/play.ts";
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
  /** What `startServer` takes besides the config and the readiness checks. */
  server: {
    drivers: Drivers;
    auth: Auth;
    rooms?: RoomService;
    realtime: { gateway: RealtimeGateway; catchup: StreamCatchup };
    feed: { games: FeedGames; members: MembershipLookup };
    games: GameApi;
    locations: LocationUplinkService;
    adminGames: AdminGamesService;
    mapsStore: BlobStore;
  };
  /** Stops what `start` started. The runtime is stopped by the drain. */
  stop(): void;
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
      signIn: { mailer: drivers.mailer, config: config.auth },
      scopedSecret: config.auth.secret,
    }),
  });

  // Map versions the pipeline published. Railway gives each bucket its own
  // credentials, so the maps bucket has its own variables.
  const mapsStore = options.mapsStore ??
    (config.mapsS3 === undefined ? drivers.blob : new S3BlobStore(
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
  });

  const push = new PushService({
    main,
    ephemeral: storage.ephemeral,
    provider: drivers.push,
    clock,
    scheduler,
    userOf: (gameId, membership) => late.rooms?.userOf(gameId, membership),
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
    hiderFix: (gameId, state) => {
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
    },
    onLeft: (gameId, userId) => rooms?.leaveGame(gameId, userId),
  });

  const adminGames = new AdminGames({
    db: main,
    clock,
    definition: playDefinition(
      foldMachine(),
      (gameId) => initialPlayStateOf(main, gameId),
    ),
    machine: "play",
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
    server: {
      drivers,
      auth,
      ...(rooms && { rooms }),
      realtime: { gateway, catchup },
      feed: { games: playGames, members },
      games: gameApi,
      locations: locationUplink(locations, members),
      adminGames,
      mapsStore,
    },
    stop() {
      retention.stop();
      locations.stop();
      push.stop();
    },
  };
}
