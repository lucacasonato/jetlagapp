// Game sync in @jetlag/client (CLI-02c) against the real server stack: real HTTP
// and WebSockets, real sessions, the rules and the geo engine on the Monaco
// fixture map. The device side is the client's `LocalStore` with the senders
// and loaders it ships; only the shell's courier is a stand-in that sends the
// request it is given.
import {
  classifierFromRules,
  CourierHandoff,
  type CourierPort,
  CourierTokens,
  createHttpClient,
  type Durable,
  type GameFold,
  gameIntentSender,
  gameViewLoader,
  type HttpClient,
  intentPayload,
  isApiProblem,
  LocalStore,
  memoryDurable,
  memoryTokenStore,
  type OutboxEvent,
  RealtimeClient,
} from "@jetlag/client";
import { intentClass, type PlayState } from "@jetlag/rules";
import { assert, assertEquals } from "@std/assert";
import { DEV_AUTH, parseConfig } from "../config.ts";
import { openStorage } from "../db/mod.ts";
import { Logger } from "../log.ts";
import { createApp } from "../server.ts";
import { buildStack } from "../stack.ts";
import {
  monacoStore,
  type Name,
  ok,
  People,
  readyMonacoRoom,
} from "./play-testing.ts";
import { SimTime } from "./time-source.ts";

const T0 = Temporal.Instant.from("2026-12-24T10:00:00Z");

const FAST = {
  base: Temporal.Duration.from({ milliseconds: 5 }),
  cap: Temporal.Duration.from({ milliseconds: 20 }),
};

async function until(
  what: string,
  check: () => boolean,
  limit = 5000,
): Promise<void> {
  const started = performance.now();
  while (!check()) {
    if (performance.now() - started > limit) {
      throw new Error(`timed out waiting for ${what}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

type CourierRequest = Parameters<CourierPort["enqueue"]>[0];
type CourierStatus = Awaited<ReturnType<CourierPort["status"]>>[number];

/**
 * The shell's courier, standing in for URLSession: it sends what it is given
 * at once and keeps the outcome until the web layer asks for it.
 */
class SendingShell implements CourierPort {
  readonly sent: CourierRequest[] = [];
  readonly #results = new Map<string, CourierStatus>();
  readonly #base: string;

  constructor(base: string) {
    this.#base = base;
  }

  async enqueue(request: CourierRequest): Promise<void> {
    this.sent.push(request);
    const response = await fetch(`${this.#base}${request.path}`, {
      method: request.method,
      headers: request.headers,
      ...(request.body === null ? {} : { body: request.body }),
    });
    const body = await response.json();
    this.#results.set(
      request.id,
      response.status === 200
        ? { id: request.id, state: "delivered", receivedAt: body.receivedAt }
        : { id: request.id, state: "failed", problemCode: body.code },
    );
  }

  status(ids: string[]): Promise<CourierStatus[]> {
    return Promise.resolve(ids.flatMap((id) => this.#results.get(id) ?? []));
  }

  addListener() {
    // The test does not report outcomes by event: the web layer reads `status`.
    return { remove: () => {} };
  }
}

/** What the app folds the cached events into here: the types it has seen, in order. */
interface Seen {
  types: string[];
}
const fold: GameFold<Seen, { type: string }> = {
  initial: () => ({ types: [] }),
  evolve: (state, event) => ({ types: [...state.types, event.type] }),
  decode: (item) => ({ type: item.type }),
};

interface Device {
  http: HttpClient;
  store: LocalStore;
  rt: RealtimeClient;
  events: OutboxEvent[];
  close(): void;
}

Deno.test("game sync on the real server: view, intents, rule violations, courier, live follow", async (t) => {
  // -- the stack, as `main.ts` builds it ---------------------------------------
  const { store: mapsStore, id: mapVersionId } = await monacoStore();
  const storage = openStorage(":memory:");
  const sim = new SimTime(T0);
  const logger = new Logger({
    clock: sim.clock,
    level: "error",
    sink: () => {},
  });
  const config = { ...parseConfig({ APP_ENV: "test" }), auth: DEV_AUTH };
  const stack = await buildStack({
    config,
    storage,
    time: { clock: sim.clock, scheduler: sim.scheduler, sim },
    logger,
    mapsStore,
  });
  const app = createApp({
    logger,
    auth: stack.auth,
    realtime: stack.server.realtime,
    api: {
      clock: sim.clock,
      rooms: stack.rooms!,
      games: stack.server.games,
      locations: stack.server.locations,
      adminGames: stack.server.adminGames,
    },
  });
  const server = Deno.serve(
    { hostname: "127.0.0.1", port: 0, onListen: () => {} },
    app.handler,
  );
  const base = `http://127.0.0.1:${server.addr.port}`;
  const wsUrl = `ws://127.0.0.1:${server.addr.port}/v1/ws`;

  const people = new People(storage, stack.auth, T0);
  await people.signInAll();
  people.seedMap(mapVersionId);
  const call = people.caller(app);
  const { gameId } = await readyMonacoRoom(call, people, mapVersionId);
  await ok(call("ada", "POST", `/v1/rooms/${gameId}/start`, {
    confirmed: true,
  }));
  const play = (): PlayState => stack.games.loaded.get(gameId)!.state;
  const eventCount = (type: string): number =>
    storage.main.prepare(
      "SELECT COUNT(*) AS n FROM game_events WHERE game_id = ? AND type = ?",
    ).get(gameId, type)!["n"] as number;

  const devices: Device[] = [];
  /** A phone for `name`: a real HTTP client, an empty local store, a realtime client. */
  async function device(name: Name, durable?: Durable): Promise<Device> {
    const userId = people.users.get(name)!;
    const http = createHttpClient({
      baseUrl: base,
      client: "test/1",
      tokens: memoryTokenStore({
        userId,
        deviceId: `${name}-dev`,
        accessToken: people.tokens.get(name)!,
        accessExpiresAt: "2030-01-01T00:00:00.000Z",
        refreshToken: "unused",
        refreshExpiresAt: "2030-01-01T00:00:00.000Z",
      }),
    });
    // The server runs on sim time, which is not the host's. A device that
    // trusted its own clock would prune a delivered record (kept 24 hours
    // after the server's receipt time) as soon as the host clock passed that.
    await http.syncClock();
    assertEquals(http.serverClock.status(), "verified");
    const store = await LocalStore.open({
      durable: durable ?? memoryDurable(),
      owner: userId,
      serverClock: http.serverClock,
      send: gameIntentSender(http.api.games),
      streamPage: (input) => http.api.games.streamPage(input),
      loadView: gameViewLoader(http.api.games),
      classify: classifierFromRules(intentClass),
      backoff: FAST,
      criticalBackoff: FAST,
    });
    const rt = new RealtimeClient({
      url: wsUrl,
      client: "test/1",
      http,
      backoff: FAST,
    });
    store.attach(rt);
    const events: OutboxEvent[] = [];
    store.outbox.onEvent((e) => events.push(e));
    const d: Device = {
      http,
      store,
      rt,
      events,
      close() {
        rt.stop();
        store.close();
      },
    };
    devices.push(d);
    return d;
  }

  /**
   * The stream's items as the server holds them for this viewer: the public
   * history below the floor (a hider stream has one) from `/view`, then the
   * catch-up pages from the floor on.
   */
  const serverItems = async (d: Device, stream: string) => {
    const view = await d.http.api.games.view({ gameId });
    const held = view.streams.find((s) => s.stream === stream)?.items ?? [];
    // The floor is the first place a page may start from: the history below
    // it is only in the view.
    for (const [at, first] of held.entries()) {
      try {
        const page = (await d.http.api.games.streamPage({
          gameId,
          stream,
          from: first.seq - 1,
          limit: 1000,
        })).items;
        return [...held.slice(0, at), ...page];
      } catch (error) {
        if (!isApiProblem(error, "stream.resync_required")) throw error;
      }
    }
    return held;
  };

  // Ada (the host) acts. Cy watches. Whatever side the draw puts them on.
  const ada = await device("ada");
  const cy = await device("cy");
  const cyGame = await cy.store.game(gameId, fold);

  await t.step("resync loads the viewer's own streams from /view", async () => {
    assertEquals(cyGame.summary(), undefined);
    const summary = await cyGame.refreshFromView();
    assertEquals(summary.status, "in_progress");
    assertEquals(summary.gameId, gameId);
    assertEquals(summary.runs.length, 2);
    assertEquals(cyGame.view(), summary.view);
    const cursors = cyGame.cursors();
    assert(cursors.length >= 1);
    for (const { stream, seq } of cursors) {
      const items = await serverItems(cy, stream);
      assertEquals(seq, items.at(-1)?.seq ?? 0);
      assertEquals(
        cyGame.items(stream).map((i) => i.seq),
        items.map((i) => i.seq),
      );
    }
    assert(cyGame.confirmed().types.length > 0);
    // Nothing of another viewer class: the cache is exactly the view's streams.
    assertEquals(
      cursors.map((c) => c.stream).sort(),
      (await cy.http.api.games.view({ gameId })).streams.map((s) => s.stream)
        .sort(),
    );
  });

  await t.step(
    "the courier sends a queued intent with a token; the outbox's later send gets the same receipt",
    async () => {
      const tokens = new CourierTokens({
        routes: ada.http.api.games,
        now: () => sim.clock.now(),
      });
      const shell = new SendingShell(base);
      const handoff = new CourierHandoff({
        outbox: ada.store.outbox,
        courier: shell,
        now: () => sim.clock.now(),
        request: tokens.request("test/1"),
      });
      await handoff.start();

      ada.store.setNetwork(false);
      const record = await ada.store.outbox.submit({
        game: gameId,
        type: "Pause",
        payload: intentPayload({ reason: "safety" }),
      });
      assertEquals(record.status, "queued");
      assert(record.critical);
      // No token yet, so nothing is handed over.
      await handoff.handOver();
      assertEquals(shell.sent.length, 0);
      assertEquals(ada.store.outbox.get(record.requestId)?.status, "queued");

      // With one, the shell gets the courier route and the bearer token.
      await tokens.ensure(gameId);
      await handoff.handOver();
      assertEquals(shell.sent.length, 1);
      const sent = shell.sent[0]!;
      assertEquals(sent.path, `/v1/games/${gameId}/courier/intents`);
      assertEquals(sent.headers["idempotency-key"], record.requestId);
      assert(sent.headers["authorization"]!.startsWith("Bearer "));
      assertEquals(ada.store.outbox.get(record.requestId)?.status, "courier");
      assertEquals(eventCount("GamePaused"), 1);

      // The web layer did not hear the result and takes the record back. The
      // session route replays the courier's receipt for the same key, so the
      // record settles with the courier's outcome and nothing happens twice.
      const [courierResult] = await shell.status([record.requestId]);
      assert(courierResult?.state === "delivered");
      await ada.store.outbox.takeBackFromCourier([record.requestId]);
      ada.store.setNetwork(true);
      await until(
        "delivered",
        () => ada.store.outbox.get(record.requestId)?.status === "delivered",
      );
      const settled = ada.store.outbox.get(record.requestId)!;
      assertEquals(
        Temporal.Instant.from(settled.receivedAt!).epochMilliseconds,
        Temporal.Instant.from(courierResult.receivedAt).epochMilliseconds,
      );
      assert(settled.stream !== undefined && settled.streamSeq !== undefined);
      assertEquals(ada.store.outbox.summary().rejected, 0);
      assertEquals(eventCount("GamePaused"), 1);
      assertEquals(play().game.pauses.length, 1);
      handoff.stop();
    },
  );

  await t.step("a courier token is refused on the session route", async () => {
    const issued = await ada.http.api.games.courierToken({ gameId });
    const response = await fetch(`${base}/v1/games/${gameId}/intents`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${issued.token}`,
        "content-type": "application/json",
        "idempotency-key": "01924f4e-0000-7000-8000-00000000cafe",
      },
      body: JSON.stringify({ type: "ApproveResume", payload: {} }),
    });
    assertEquals(response.status, 403);
    await response.body?.cancel();
  });

  await t.step(
    "a rule violation ends as a rejected item with the rule's code",
    async () => {
      // The game is paused, so a second pause is against the rules.
      const record = await ada.store.outbox.submit({
        game: gameId,
        type: "Pause",
        payload: intentPayload({ reason: "safety" }),
      });
      await until(
        "a rejection",
        () =>
          ada.store.outbox.deliveryState(record.requestId)?.kind === "rejected",
      );
      const state = ada.store.outbox.deliveryState(record.requestId)!;
      assert(state.kind === "rejected");
      assertEquals(state.code, "game.rule_violation");
      assertEquals(state.params["rule"], "error.game_already_paused");
      assertEquals(ada.store.outbox.summary().rejected, 1);
      assert(ada.events.some((e) => e.kind === "rejected"));
      assertEquals(eventCount("GamePaused"), 1);
      // It is never sent again, however often the outbox looks.
      ada.store.outbox.flush();
      await new Promise((resolve) => setTimeout(resolve, 30));
      assertEquals(ada.store.outbox.get(record.requestId)?.attempts, 1);
      await ada.store.outbox.dismiss(record.requestId);
    },
  );

  await t.step(
    "a delivered intent's receipt says where its events landed",
    async () => {
      const record = await ada.store.outbox.submit({
        game: gameId,
        type: "ApproveResume",
        payload: {},
      });
      await until(
        "delivered",
        () => ada.store.outbox.get(record.requestId)?.status === "delivered",
      );
      const done = ada.store.outbox.get(record.requestId)!;
      assert(done.stream !== undefined && done.streamSeq !== undefined);
      const landed = (await serverItems(ada, done.stream)).find((i) =>
        i.seq === done.streamSeq
      );
      assert(landed !== undefined);
      assert(
        landed.type === "GameResumeApproved" || landed.type === "GameResumed",
        landed.type,
      );
    },
  );

  await t.step(
    "what happened while a device was away is merged from /view",
    async () => {
      const before = cyGame.cursors();
      await cyGame.refreshFromView();
      const after = cyGame.cursors();
      assert(
        after.some((c) =>
          c.seq > (before.find((b) => b.stream === c.stream)?.seq ?? 0)
        ),
      );
      for (const { stream, seq } of after) {
        const items = await serverItems(cy, stream);
        assertEquals(seq, items.at(-1)?.seq ?? 0);
        assertEquals(
          cyGame.items(stream).map((i) => i.seq),
          items.map((i) => i.seq),
        );
      }
      const types = cyGame.confirmed().types;
      assert(types.includes("GamePaused"));
      assert(types.includes("GameResumeApproved"));
    },
  );

  await t.step(
    "a cursor ahead of the server makes the realtime client resync from /view",
    async () => {
      const probe = await device("cy");
      const sync = await probe.store.game(gameId, fold);
      const stream = cyGame.cursors()[0]!.stream;
      const resyncs: string[] = [];
      const subscription = probe.rt.subscribe(gameId, {
        apply: (batch) => sync.apply(batch),
        subscribed: (info) => sync.subscribed(info),
        resync: (info) => {
          resyncs.push(info.reason);
          return sync.resync(info);
        },
      }, [{ stream, seq: 9999 }]);
      probe.rt.start();
      await until("the resync", () => resyncs.length > 0);
      assertEquals(resyncs, ["cursor_ahead"]);
      const items = await serverItems(probe, stream);
      const head = items.at(-1)?.seq ?? 0;
      await until(
        "the cursor",
        () => sync.cursors().some((c) => c.stream === stream && c.seq === head),
      );
      assertEquals(
        sync.items(stream).map((i) => i.seq),
        items.map((i) => i.seq),
      );
      // The realtime client follows from where the view put it.
      await until(
        "the subscription's cursor",
        () =>
          subscription.cursors().find((c) => c.stream === stream)?.seq === head,
      );
      subscription.close();
    },
  );

  await t.step(
    "a follower receives live events and holds each once",
    async () => {
      const watcher = await device("cy");
      const { game: sync } = await watcher.store.follow(
        watcher.rt,
        gameId,
        fold,
      );
      watcher.rt.start();
      await until("live", () => watcher.rt.state.kind === "live");
      await until(
        "history",
        () => sync.confirmed().types.includes("GamePaused"),
      );
      // The host forces the game on: online only, so it is sent at once.
      const forced = await ada.store.outbox.submit({
        game: gameId,
        type: "ForceResume",
        payload: { confirmed: true },
      });
      assertEquals(forced.status, "delivered");
      await until(
        "the live event",
        () => sync.confirmed().types.includes("GameResumed"),
      );
      for (const { stream } of sync.cursors()) {
        const items = await serverItems(watcher, stream);
        assertEquals(
          sync.items(stream).map((i) => i.seq),
          items.map((i) => i.seq),
        );
      }
      assertEquals(play().game.pauses.length, 1);
    },
  );

  // -- done -------------------------------------------------------------------
  for (const d of devices) d.close();
  await server.shutdown();
  stack.push.stop();
  stack.stop();
  stack.gateway.shutdown();
  await stack.games.stop();
  storage.close();
});
