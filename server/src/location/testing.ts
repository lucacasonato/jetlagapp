// Test harness for the location pipeline: the realtime harness (real actor,
// real gateway, fake sockets) with a `LocationService` in place of the stub
// ingest. The location facts are a plain object the test changes, so a pause
// or a Move window starts exactly when the test says.
import type { Fix, LocBatch } from "@jetlag/api/realtime";
import type { GameState } from "@jetlag/rules";
import type { Authenticator } from "../api/context.ts";
import { Logger } from "../log.ts";
import { type App, createApp } from "../server.ts";
import {
  type FakeSocket,
  GAME,
  type Harness,
  harness,
  membersByName,
} from "../realtime/testing.ts";
import { T0, testGame } from "../push/testing.ts";
import type { Notification } from "../push/policy.ts";
import {
  type LocationFacts,
  LocationService,
  type LocationServiceOptions,
  locationUplink,
  type RunLocationFacts,
} from "./mod.ts";

export { GAME, T0 };

export const SEEKING: RunLocationFacts = {
  phase: "seeking",
  hidingPeriodStartedAt: T0.subtract({ hours: 1 }),
  endedAt: null,
  moveWindows: [],
  trackerReversed: false,
};

export interface Notified {
  gameId: string;
  membership: string;
  notification: Notification;
}

export interface LocationHarness extends Harness {
  loc: LocationService;
  facts: LocationFacts;
  notified: Notified[];
  /** Changes the facts and tells the service, like an actor commit does. */
  change(over: {
    game?: Partial<GameState>;
    run?: Partial<RunLocationFacts> | null;
  }): void;
}

/** The wire form of an Instant, `seconds` before the harness clock. */
export const ago = (h: Harness, seconds: number): string =>
  h.sim.clock.now().subtract({ seconds }).toString({
    fractionalSecondDigits: 3,
  });

export const fix = (
  at: string,
  lat: number,
  lng: number,
  over: Partial<Fix> = {},
): Fix => ({ at, lat, lng, acc: 10, src: "fg", ...over });

export const batch = (fixes: Fix[], batchSeq = 0): LocBatch => ({
  game: GAME,
  batchSeq,
  fixes,
});

export async function locationHarness(
  options: Partial<Omit<LocationServiceOptions, "db" | "clock" | "scheduler">> =
    {},
): Promise<LocationHarness> {
  const listeners = new Set<() => void>();
  const notified: Notified[] = [];
  const state = {
    facts: { game: testGame(), run: SEEKING } as LocationFacts,
  };
  // The gateway needs the ingest and the ingest needs the gateway.
  const late: { service?: LocationService } = {};
  const h = await harness({
    locations: {
      ingest: (input) => late.service!.ingest(input),
    },
  });
  const service = late.service = new LocationService({
    clock: h.sim.clock,
    scheduler: h.sim.scheduler,
    db: h.storage.ephemeral,
    games: {
      feed: (gameId) =>
        Promise.resolve(
          gameId !== GAME ? undefined : {
            gameId,
            facts: () => state.facts,
            subscribe: (listener) => {
              listeners.add(listener);
              return () => listeners.delete(listener);
            },
          },
        ),
    },
    sink: h.gateway,
    notify: (gameId, _game, membership, notification) =>
      notified.push({ gameId, membership, notification }),
    ...options,
  });
  const stop = h.stop;
  const lh = h as LocationHarness;
  lh.loc = service;
  lh.notified = notified;
  Object.defineProperty(lh, "facts", { get: () => state.facts });
  lh.change = (over) => {
    const { game, run } = state.facts;
    state.facts = {
      game: { ...game, ...over.game },
      run: over.run === null ? null : { ...(run ?? SEEKING), ...over.run },
    };
    for (const listener of [...listeners]) listener();
  };
  lh.stop = () => {
    service.stop();
    return stop();
  };
  return lh;
}

/** Connects `name`, subscribes to the game and returns the socket. */
export async function subscribed(
  h: Harness,
  name: string,
): Promise<FakeSocket> {
  const socket = await h.connect(name);
  await socket.say({ t: "sub", id: 2, game: GAME });
  socket.take();
  return socket;
}

/** The `locs` frames a socket received since the last `take`. */
export function locFrames(socket: FakeSocket) {
  return socket.take().filter((f) => f.t === "locs");
}

/** Uploads a batch over the socket of `socket`. */
export function upload(
  socket: FakeSocket,
  fixes: Fix[],
  id = 10,
  batchSeq = 0,
): Promise<void> {
  return socket.say({ t: "loc", id, ...batch(fixes, batchSeq) });
}

/** The HTTP app with the realtime gateway and the location uplink. Authenticates `Bearer tok-<name>`. */
export function locationApp(h: LocationHarness): App {
  const authenticator: Authenticator = {
    async authenticate(request) {
      const token = request.headers.get("authorization")?.slice(7);
      const session = token === undefined
        ? null
        : await h.verifier.verify(token);
      return session === null ? null : {
        kind: "user",
        userId: session.userId,
        sessionId: `ses_${session.userId}`,
        deviceId: null,
        emailVerified: true,
        entitlements: [],
        adminScopes: [],
        sessionScope: "user",
        strongAuthAt: null,
      };
    },
  };
  return createApp({
    logger: new Logger({ clock: h.sim.clock, sink: () => {} }),
    realtime: { gateway: h.gateway, catchup: h.catchup },
    api: {
      clock: h.sim.clock,
      authenticator,
      locations: locationUplink(h.loc, membersByName),
    },
  });
}

/** A gzip body, as the native uploader sends it. */
export async function gzip(text: string): Promise<Uint8Array<ArrayBuffer>> {
  const stream = new Blob([text]).stream().pipeThrough(
    new CompressionStream("gzip"),
  );
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
