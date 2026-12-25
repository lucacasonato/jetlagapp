import { describe, expect, test } from "vitest";
import { RealtimeClient } from "../realtime.ts";
import { ServerClock } from "../server-clock.ts";
import {
  FakeHttp,
  FakeSocket,
  fixedRandom,
  flush,
  gameView,
  ManualTime,
  seconds,
  T0,
  welcome,
} from "../testing.ts";
import { type Durable, memoryDurable, TABLE } from "./durable.ts";
import type { GameFold } from "./game-sync.ts";
import { LocalStore } from "./local-store.ts";
import { classify, countingRandom, FakeServer } from "./testing.ts";

const fold: GameFold<{ n: number }, { type: "E" }> = {
  initial: () => ({ n: 0 }),
  evolve: (s) => ({ n: s.n + 1 }),
  decode: (item) => (item.type === "E" ? { type: "E" } : undefined),
};

async function open(
  options: {
    durable?: Durable;
    owner?: string;
    time?: ManualTime;
    down?: boolean;
  } = {},
) {
  const time = options.time ?? new ManualTime();
  const clock = new ServerClock(time);
  const server = new FakeServer(() => clock.now());
  server.down = options.down ?? false;
  const store = await LocalStore.open({
    durable: options.durable ?? memoryDurable(),
    owner: options.owner ?? "u1",
    serverClock: clock,
    send: server.send,
    streamPage: ({ stream }) =>
      Promise.resolve({ stream, items: [], head: 0, nextFrom: null }),
    loadView: () => Promise.resolve(gameView({})),
    classify,
    local: time,
    timers: time,
    random: countingRandom(),
  });
  return { time, clock, server, store };
}

describe("owner", () => {
  test("the same account reopens its store", async () => {
    const durable = memoryDurable();
    const a = await open({ durable });
    a.store.connectivity.setNetwork(false);
    await a.store.outbox.submit({ game: "g1", type: "Ask", payload: {} });
    a.store.close();
    // The next run starts with no network: the record is still there.
    const b = await open({ durable, down: true });
    expect(b.store.wiped).toBe(false);
    expect(b.store.outbox.pending()).toHaveLength(1);
    b.store.close();
  });

  test("records from an earlier run are sent when the store opens", async () => {
    const durable = memoryDurable();
    const a = await open({ durable });
    a.store.connectivity.setNetwork(false);
    await a.store.outbox.submit({ game: "g1", type: "Answer", payload: {} });
    a.store.close();
    const b = await open({ durable });
    await flush();
    expect(b.server.count("Answer")).toBe(1);
    expect(b.store.outbox.pending()).toEqual([]);
  });

  test("another account finds nothing of the first one's", async () => {
    const durable = memoryDurable();
    const a = await open({ durable });
    a.store.connectivity.setNetwork(false);
    await a.store.outbox.submit({ game: "g1", type: "Ask", payload: {} });
    const game = await a.store.game("g1", fold);
    await game.apply({
      stream: "s",
      items: [{
        seq: 1,
        at: T0.toString({ fractionalSecondDigits: 3 }),
        type: "E",
        view: "full",
        data: { secret: "seeker question" },
      }],
    });
    a.store.close();

    const b = await open({ durable, owner: "u2" });
    expect(b.store.wiped).toBe(true);
    expect(b.store.outbox.records()).toEqual([]);
    expect((await b.store.game("g1", fold)).items()).toEqual([]);
    expect(JSON.stringify(await durable.list(TABLE.event))).not.toContain(
      "seeker question",
    );
  });

  test("wipe empties everything, for sign-out", async () => {
    const durable = memoryDurable();
    const a = await open({ durable });
    a.store.connectivity.setNetwork(false);
    await a.store.outbox.submit({ game: "g1", type: "Ask", payload: {} });
    await a.store.wipe();
    for (const table of Object.values(TABLE)) {
      expect(await durable.list(table)).toEqual([]);
    }
  });
});

describe("clock offset", () => {
  test("is kept, and restored as unverified on a cold start", async () => {
    const durable = memoryDurable();
    const a = await open({ durable });
    // The server is 40 s ahead.
    a.clock.addExchange(
      a.time.mono(),
      a.time.mono(),
      a.time.wall().add(seconds(40)),
    );
    await flush();
    expect(
      (await durable.get(TABLE.meta, "clockOffset")) as string,
    ).toBe("PT40S");
    a.store.close();

    const b = await open({ durable });
    expect(b.clock.status()).toBe("unverified");
    expect(b.clock.offset().total({ unit: "second" })).toBe(40);
  });
});

describe("wiring", () => {
  function realtime(time: ManualTime) {
    const http = new FakeHttp(time);
    const sockets: FakeSocket[] = [];
    const client = new RealtimeClient({
      url: "wss://example.test/v1/ws",
      client: "test/1",
      http: http.asHttp(),
      local: time,
      timers: time,
      random: fixedRandom(1),
      openSocket: () => {
        const socket = new FakeSocket();
        sockets.push(socket);
        return socket.asWebSocket();
      },
    });
    return { client, sockets };
  }

  test("connectivity follows the socket, and the outbox flushes when it returns", async () => {
    const { time, store, server } = await open();
    const rt = realtime(time);
    store.attach(rt.client);
    rt.client.start();
    await flush();
    rt.sockets[0]!.open();
    rt.sockets[0]!.receive(welcome());
    await flush();
    expect(store.connectivity.state().kind).toBe("live");

    // The socket drops and the network is down for a while.
    server.down = true;
    rt.sockets[0]!.end(1006);
    await flush();
    const record = await store.outbox.submit({
      game: "g1",
      type: "Answer",
      payload: {},
    });
    await flush();
    expect(store.connectivity.canReach()).toBe(false);
    expect(store.outbox.get(record.requestId)?.status).toBe("queued");

    server.down = false;
    time.advance(seconds(60));
    await flush();
    const socket = rt.sockets.at(-1)!;
    socket.open();
    socket.receive(welcome());
    await flush();
    expect(store.connectivity.state().kind).toBe("live");
    expect(store.outbox.get(record.requestId)?.status).toBe("delivered");
    expect(server.count("Answer")).toBe(1);
  });

  test("low-bandwidth mode is reported to the server as `low`", async () => {
    const { time, store } = await open();
    const rt = realtime(time);
    store.attach(rt.client);
    rt.client.start();
    await flush();
    const socket = rt.sockets[0]!;
    socket.open();
    socket.receive(welcome());
    await flush();
    expect(socket.frames("state").at(-1)).toEqual({ t: "state", fg: true });
    store.lowBandwidth.set("on");
    expect(socket.frames("state").at(-1)).toEqual({
      t: "state",
      fg: true,
      low: true,
    });
    store.setForeground(false, rt.client);
    expect(socket.frames("state").at(-1)).toEqual({
      t: "state",
      fg: false,
      low: true,
    });
    store.lowBandwidth.set("off");
    expect(socket.frames("state").at(-1)).toEqual({ t: "state", fg: false });
  });

  test("follow subscribes a game from its stored cursors", async () => {
    const { time, store } = await open();
    const rt = realtime(time);
    const game = await store.game("g1", fold);
    await game.apply({
      stream: "s",
      items: [{
        seq: 4,
        at: T0.toString({ fractionalSecondDigits: 3 }),
        type: "E",
        view: "full",
        data: {},
      }],
    });
    // A stored cursor of 4 is not a gap: the first event is accepted at 5.
    rt.client.start();
    await store.follow(rt.client, "g1", fold);
    await flush();
    rt.sockets[0]!.open();
    rt.sockets[0]!.receive(welcome());
    await flush();
    expect(rt.sockets[0]!.frames("sub")[0]).toMatchObject({
      game: "g1",
      from: [{ stream: "s", seq: 4 }],
    });
  });

  test("an outbox record gets the game's last applied seq as basedOnSeq", async () => {
    const { store } = await open();
    const game = await store.game("g1", fold);
    await game.apply({
      stream: "s",
      items: [{
        seq: 7,
        at: T0.toString({ fractionalSecondDigits: 3 }),
        type: "E",
        view: "full",
        data: {},
      }],
    });
    store.setNetwork(false);
    const record = await store.outbox.submit({
      game: "g1",
      type: "Ask",
      payload: {},
    });
    expect(record.basedOnSeq).toBe(7);
  });

  test("durability says whether the platform may evict", async () => {
    const a = await open({ durable: memoryDurable({ persistent: true }) });
    expect(await a.store.durability()).toBe("persistent");
    const b = await open({ durable: memoryDurable({ persistent: false }) });
    expect(await b.store.durability()).toBe("best_effort");
  });
});
