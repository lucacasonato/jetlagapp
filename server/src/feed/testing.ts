// Test harness for the feed: the real play machine in a real actor, the real
// projection into viewer streams, the gateway, the HTTP app and the media
// routes. Users are `usr_<name>`, memberships `<name>`: `ada` and `bo` are team
// A (hiding in run 1), `cy` and `di` team B (seeking), `eve` spectates.
import type { MessageView } from "@jetlag/api";
import {
  accept,
  createPlayMachine,
  defaultRunSettings,
  type EventDraft,
  type GameConfig,
  gameVisibility,
  initialGameState,
  initialPlayState,
  type Intent,
  type Machine,
  type MembershipId,
  NO_REVEALS,
  type PlayEvent,
  type PlayIntent,
  type PlayState,
  type Viewer,
} from "@jetlag/rules";
import { systemClock } from "@jetlag/time";
import type { Authenticator } from "../api/context.ts";
import { MemoryIdempotencyStore } from "../api/idempotency.ts";
import type { Storage } from "../db/mod.ts";
import { FakeS3Server } from "../drivers/s3-testing.ts";
import { S3ObjectStorage } from "../drivers/s3.ts";
import type { GameDefinition } from "../game/definition.ts";
import { GameRuntime } from "../game/runtime.ts";
import { openTestStorage } from "../game/testing.ts";
import { SimTime } from "../game/time-source.ts";
import { Logger } from "../log.ts";
import { MediaService } from "../media/service.ts";
import { MediaStore } from "../media/store.ts";
import { member, seedUser, T0, testGameConfig } from "../push/testing.ts";
import { StreamCatchup } from "../realtime/catchup.ts";
import { runtimeDirectory } from "../realtime/directory.ts";
import { RealtimeGateway } from "../realtime/gateway.ts";
import { StreamStore } from "../realtime/streams.ts";
import {
  FakeSocket,
  FakeVerifier,
  membersByName,
} from "../realtime/testing.ts";
import { type App, createApp } from "../server.ts";
import { FeedReads, StreamMediaAudience } from "./read.ts";
import { FeedService } from "./service.ts";
import { runtimeFeedGames, viewerStreams } from "./mod.ts";

// deno-lint-ignore no-explicit-any
type Json = any;

export const GAME = "gam_1";
export { member, T0 };

export type EmitIntent = Intent<
  "Emit",
  { type: PlayEvent["type"]; payload: unknown; runId?: string }
>;
type TestIntent = PlayIntent | EmitIntent;

/** The play machine, plus a test-only intent that emits any event. */
function testMachine(): Machine<PlayState, TestIntent, PlayEvent> {
  const play = createPlayMachine({
    center: () => null,
    distanceMeters: () => 0,
  });
  return {
    decide(state, intent, ctx) {
      if (intent.type !== "Emit") {
        return play.decide(state, intent as PlayIntent, ctx);
      }
      const { type, payload, runId } = (intent as EmitIntent).payload;
      return accept<PlayEvent>({
        type,
        payload,
        ...(runId === undefined ? {} : { runId }),
        visibility: gameVisibility.visibilityOf(
          type as never,
          payload as never,
        ),
      } as unknown as EventDraft<PlayEvent>);
    },
    evolve: (state, event) => play.evolve(state, event),
    nextDeadlines: (state) => play.nextDeadlines(state),
  };
}

export function playDefinition(
  config: GameConfig,
): GameDefinition<PlayState, TestIntent, PlayEvent> {
  return {
    machine: testMachine(),
    stateSchemaVersion: 1,
    eventSchemaVersion: 1,
    initialState: () =>
      initialPlayState(
        initialGameState(config),
        defaultRunSettings("S", "metric"),
      ),
    visibility: gameVisibility as GameDefinition<
      PlayState,
      TestIntent,
      PlayEvent
    >["visibility"],
    viewers(state) {
      const viewers: Viewer[] = [
        { class: "hider_team" },
        { class: "seeker_side" },
        { class: "spectator" },
      ];
      for (const m of state.game.config.roster.members) {
        viewers.push({
          class: "user_private",
          membership: m.id as MembershipId,
        });
      }
      return viewers;
    },
    revealState: (state) => ({
      ...NO_REVEALS,
      gameEnded: state.game.status === "completed",
    }),
  };
}

export interface FeedHarness {
  storage: Storage;
  sim: SimTime;
  runtime: GameRuntime<PlayState, TestIntent, PlayEvent>;
  gateway: RealtimeGateway;
  media: MediaService;
  mediaStore: MediaStore;
  feed: FeedService;
  /** The shared idempotency store of the app. Feed writes must not use it. */
  idempotency: MemoryIdempotencyStore;
  verifier: FakeVerifier;
  app: App;
  /** Starts the game: team A hides in run 1. */
  start(): Promise<void>;
  /** Puts any event into the log, as the realtime tests do. */
  emit(
    type: PlayEvent["type"],
    payload: unknown,
    runId?: string,
  ): Promise<void>;
  /** An HTTP call as `name`. */
  call(
    name: string | null,
    method: string,
    path: string,
    body?: unknown,
  ): Promise<{ status: number; body: Json; text: string }>;
  /** A write as `name` under a chosen `Idempotency-Key`, to repeat it. */
  send(
    name: string,
    method: string,
    path: string,
    key: string,
    body?: unknown,
  ): Promise<
    { status: number; body: Json; text: string; replayed: boolean }
  >;
  /** A fresh `Idempotency-Key`. */
  nextKey(): string;
  /** The messages of a channel as `name` sees them. */
  history(name: string, channel: string): Promise<MessageView[]>;
  /** Posts text and returns the message id. */
  say(name: string, channel: string, text: string): Promise<string>;
  /** A committed media record in the chat, as if uploaded by `name`. */
  mediaFor(name: string, status?: string): string;
  connect(name: string): Promise<FakeSocket>;
  stop(): Promise<void>;
}

let counter = 0;
const nextKey = () =>
  `01924f4e-0000-7000-8000-${String(++counter).padStart(12, "0")}`;

export async function feedHarness(): Promise<FeedHarness> {
  const storage = openTestStorage(":memory:", [GAME]);
  const sim = new SimTime(T0);
  const config = testGameConfig();
  const runtime = new GameRuntime({
    storage,
    clock: sim.clock,
    scheduler: sim.scheduler,
    definition: playDefinition(config),
  });
  await runtime.start();
  const verifier = new FakeVerifier();
  for (const name of ["ada", "bo", "cy", "di", "eve"]) {
    verifier.add(name);
    seedUser(storage.main, `usr_${name}`);
  }
  const streams = new StreamStore(storage.main);
  const games = runtimeDirectory(runtime, (state) => state.game);
  const gateway = new RealtimeGateway({
    clock: sim.clock,
    scheduler: sim.scheduler,
    sessions: verifier,
    games,
    members: membersByName,
    streams,
    locations: { ingest: () => Promise.resolve({ ok: true }) },
  });
  const catchup = new StreamCatchup({ games, members: membersByName, streams });

  const s3 = FakeS3Server.start(systemClock);
  const mediaStore = new MediaStore(storage.main);
  const media = new MediaService({
    storage: new S3ObjectStorage(s3.config, systemClock),
    store: mediaStore,
    clock: sim.clock,
    audience: new StreamMediaAudience(
      storage.main,
      viewerStreams(games, membersByName),
    ),
  });
  const feed = new FeedService({
    games: runtimeFeedGames(
      runtime,
      (state) => state,
      (intent) => intent as unknown as TestIntent,
    ),
    members: membersByName,
    reads: new FeedReads(storage.main),
    clock: sim.clock,
    media: { service: media, store: mediaStore },
  });

  const idempotency = new MemoryIdempotencyStore();
  const authenticator: Authenticator = {
    async authenticate(request) {
      const token = request.headers.get("authorization")?.slice(7);
      const session = token === undefined ? null : await verifier.verify(token);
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
  const app = createApp({
    logger: new Logger({ clock: sim.clock, sink: () => {} }),
    realtime: { gateway, catchup },
    api: { clock: sim.clock, authenticator, media, feed, idempotency },
  });

  let intents = 0;
  const h: FeedHarness = {
    storage,
    sim,
    runtime,
    gateway,
    media,
    mediaStore,
    feed,
    idempotency,
    verifier,
    app,
    async start() {
      const actor = (await runtime.actor(GAME))!;
      const result = await actor.submit({
        intent: {
          type: "StartGame",
          payload: {
            hidingOrder: ["team_a", "team_b"],
            rngSeedCommitment: "commitment",
            startLocation: null,
          },
          intentId: "start",
        } as unknown as PlayIntent,
        userId: "usr_ada",
        actor: member("ada"),
      });
      if (!result.ok) throw new Error(result.error.code);
    },
    async emit(type, payload, runId) {
      const actor = (await runtime.actor(GAME))!;
      const result = await actor.submit({
        intent: {
          type: "Emit",
          payload: { type, payload, ...(runId === undefined ? {} : { runId }) },
          intentId: `emit-${++intents}`,
        },
        userId: "usr_ada",
        actor: member("ada"),
      });
      if (!result.ok) throw new Error(result.error.code);
    },
    async send(name, method, path, key, body) {
      const headers = new Headers({
        authorization: `Bearer tok-${name}`,
        "idempotency-key": key,
      });
      if (body !== undefined) headers.set("content-type", "application/json");
      const response = await app.handler(
        new Request(`http://localhost${path}`, {
          method,
          headers,
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        }),
      );
      const text = await response.text();
      return {
        status: response.status,
        text,
        body: text === "" ? undefined : JSON.parse(text),
        replayed: response.headers.get("idempotency-replayed") === "true",
      };
    },
    nextKey,
    async call(name, method, path, body) {
      if (name !== null && method !== "GET") {
        const { replayed: _, ...res } = await h.send(
          name,
          method,
          path,
          nextKey(),
          body,
        );
        return res;
      }
      const headers = new Headers();
      if (name !== null) headers.set("authorization", `Bearer tok-${name}`);
      if (method !== "GET") headers.set("idempotency-key", nextKey());
      if (body !== undefined) headers.set("content-type", "application/json");
      const response = await app.handler(
        new Request(`http://localhost${path}`, {
          method,
          headers,
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        }),
      );
      const text = await response.text();
      return {
        status: response.status,
        text,
        body: text === "" ? undefined : JSON.parse(text),
      };
    },
    async history(name, channel) {
      const res = await h.call(
        name,
        "GET",
        `/v1/games/${GAME}/feed?channel=${
          encodeURIComponent(channel)
        }&limit=200`,
      );
      if (res.status !== 200) throw new Error(res.text);
      return res.body.items;
    },
    async say(name, channel, text) {
      const res = await h.call(
        name,
        "POST",
        `/v1/games/${GAME}/feed/messages`,
        {
          channel,
          body: { kind: "text", text },
        },
      );
      if (res.status !== 200) throw new Error(res.text);
      return res.body.messageId;
    },
    mediaFor(name, status = "uploaded") {
      const id = `med_${crypto.randomUUID()}`;
      mediaStore.insert({
        id,
        ownerUserId: `usr_${name}`,
        gameId: GAME,
        purpose: "chat",
        declaredSha256: "0".repeat(64),
        declaredThumbSha256: null,
        mime: "image/jpeg",
        bytes: 10,
        bucketKey: `quarantine/${id}/original`,
        multipartUploadId: null,
        partSize: null,
        createdAt: sim.clock.now(),
      });
      storage.main.prepare("UPDATE media_objects SET status = ? WHERE id = ?")
        .run(status, id);
      return id;
    },
    async connect(name) {
      const socket = new FakeSocket();
      socket.handle = gateway.accept(socket);
      await socket.say({
        t: "hello",
        id: 1,
        proto: 2,
        client: "test/1",
        token: `tok-${name}`,
      });
      socket.take();
      await socket.say({ t: "sub", id: 2, game: GAME });
      return socket;
    },
    async stop() {
      gateway.shutdown();
      await runtime.stop();
      await s3.close();
      storage.close();
    },
  };
  return h;
}
