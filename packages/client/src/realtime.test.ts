import type { StreamItem } from "@jetlag/api/realtime";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { ApiProblemError } from "./problems.ts";
import { type GameHandler, RealtimeClient } from "./realtime.ts";
import {
  FakeHttp,
  FakeSocket,
  fixedRandom,
  flush,
  iso,
  item,
  ManualTime,
  seconds,
  T0,
  welcome,
} from "./testing.ts";

interface Rig {
  time: ManualTime;
  http: FakeHttp;
  sockets: FakeSocket[];
  client: RealtimeClient;
  /** The newest socket. */
  last(): FakeSocket;
  /** Opens the newest socket and completes the handshake. */
  live(): Promise<FakeSocket>;
}

function rig(options: { random?: number } = {}): Rig {
  const time = new ManualTime();
  const http = new FakeHttp(time);
  const sockets: FakeSocket[] = [];
  const client = new RealtimeClient({
    url: "wss://example.test/v1/ws",
    client: "test/1",
    http: http.asHttp(),
    local: time,
    timers: time,
    random: fixedRandom(options.random ?? 1),
    openSocket: () => {
      const socket = new FakeSocket();
      sockets.push(socket);
      return socket.asWebSocket();
    },
  });
  const r: Rig = {
    time,
    http,
    sockets,
    client,
    last: () => sockets.at(-1)!,
    async live() {
      await flush();
      const socket = r.last();
      socket.open();
      socket.receive(welcome());
      await flush();
      return socket;
    },
  };
  return r;
}

/** Applies what it is given and keeps it. */
class Log {
  applied: { stream: string; seqs: number[] }[] = [];
  resyncs: unknown[] = [];
  rebinds: unknown[] = [];
  ended: string[] = [];
  views: string[] = [];
  locations: unknown[] = [];
  resyncTo = 0;
  fail: unknown = undefined;
  apply(batch: { stream: string; items: readonly StreamItem[] }) {
    if (this.fail !== undefined) {
      const error = this.fail;
      this.fail = undefined;
      throw error;
    }
    this.applied.push({
      stream: batch.stream,
      seqs: batch.items.map((i) => i.seq),
    });
  }
  resync(info: { stream: string; reason: "cursor_ahead" | "too_far_behind" }) {
    this.resyncs.push(info);
    return Promise.resolve(this.resyncTo);
  }
  rebind(info: { stream: string; seq: number; view: string }) {
    this.rebinds.push(info);
  }
  subscribed(info: { view: string }) {
    this.views.push(info.view);
  }
  locations_(items: unknown[]) {
    this.locations.push(items);
  }
  ended_(reason: string) {
    this.ended.push(reason);
  }
  get seqs(): number[] {
    return this.applied.flatMap((a) => a.seqs);
  }
}

const handlerOf = (log: Log): GameHandler => ({
  apply: (b) => log.apply(b),
  resync: (i) => log.resync(i),
  rebind: (i) => log.rebind(i),
  subscribed: (i) => log.subscribed(i),
  locations: (i) => log.locations_([...i]),
  ended: (r) => log.ended_(r),
});

const subOk = (id: number, heads: Record<string, number>) => ({
  t: "subOk",
  id,
  game: "g1",
  view: "seeker_side",
  streams: Object.entries(heads).map(([stream, head]) => ({ stream, head })),
});

const ev = (stream: string, seq: number) => ({
  t: "ev",
  game: "g1",
  s: stream,
  ...item(seq),
});

describe("handshake", () => {
  test("says hello with the token, reports foreground, subscribes from the cursors", async () => {
    const r = rig();
    const log = new Log();
    r.client.subscribe("g1", handlerOf(log), [{
      stream: "seeker_side",
      seq: 4,
    }]);
    r.client.start();
    expect(r.client.state).toEqual({ kind: "connecting", attempt: 0 });
    const socket = await r.live();
    expect(socket.frames("hello")).toEqual([{
      t: "hello",
      id: 1,
      proto: 2,
      client: "test/1",
      token: "t1",
    }]);
    expect(socket.frames("state")).toEqual([{ t: "state", fg: true }]);
    expect(socket.frames("sub")).toEqual([{
      t: "sub",
      id: 2,
      game: "g1",
      from: [{ stream: "seeker_side", seq: 4 }],
    }]);
    expect(r.client.state).toEqual({ kind: "live" });
    expect(r.http.serverClock.status()).toBe("verified");
  });

  test("a subscription made while live is sent at once, and close sends unsub", async () => {
    const r = rig();
    r.client.start();
    const socket = await r.live();
    const sub = r.client.subscribe("g1", handlerOf(new Log()));
    expect(socket.frames("sub")).toHaveLength(1);
    sub.close();
    expect(socket.frames("unsub")).toHaveLength(1);
  });

  test("no welcome in time: the socket is given up on and retried", async () => {
    const r = rig();
    r.client.start();
    await flush();
    r.last().open();
    r.time.advance(Temporal.Duration.from({ milliseconds: 10_100 }));
    expect(r.client.state.kind).toBe("waiting");
    r.time.advance(seconds(1));
    await flush();
    expect(r.sockets).toHaveLength(2);
  });
});

describe("events", () => {
  let r: Rig;
  let log: Log;
  let socket: FakeSocket;
  beforeEach(async () => {
    r = rig();
    log = new Log();
    r.client.start();
    r.client.subscribe("g1", handlerOf(log), [{
      stream: "seeker_side",
      seq: 0,
    }]);
    socket = await r.live();
  });

  test("batches and single events arrive in order, and duplicates are dropped", async () => {
    socket.receive(subOk(2, { seeker_side: 3 }));
    socket.receive({
      t: "evs",
      game: "g1",
      s: "seeker_side",
      from: 1,
      items: [item(1), item(2), item(3)],
    });
    socket.receive(ev("seeker_side", 3));
    socket.receive(ev("seeker_side", 4));
    socket.receive({
      t: "evs",
      game: "g1",
      s: "seeker_side",
      from: 3,
      items: [item(3), item(4), item(5)],
    });
    await flush();
    expect(log.applied).toEqual([
      { stream: "seeker_side", seqs: [1, 2, 3] },
      { stream: "seeker_side", seqs: [4] },
      { stream: "seeker_side", seqs: [5] },
    ]);
    expect(log.views).toEqual(["seeker_side"]);
  });

  test("a gap is not applied: the client subscribes again from its cursor", async () => {
    socket.receive(ev("seeker_side", 1));
    socket.receive(ev("seeker_side", 3));
    await flush();
    expect(log.seqs).toEqual([1]);
    const subs = socket.frames("sub");
    expect(subs.at(-1)).toMatchObject({
      from: [{ stream: "seeker_side", seq: 1 }],
    });
    expect(subs).toHaveLength(2);
  });

  test("a stream without a cursor starts at the head the server reports", async () => {
    socket.receive(subOk(2, { seeker_side: 0, "user:u1": 7 }));
    socket.receive(ev("user:u1", 8));
    socket.receive(ev("user:u1", 8));
    await flush();
    expect(log.applied).toEqual([{ stream: "user:u1", seqs: [8] }]);
  });

  test("the cursor moves only after apply has finished", async () => {
    const sub = r.client.subscribe("g1", {
      ...handlerOf(log),
      apply: () => new Promise<void>(() => {}),
    }, [{ stream: "seeker_side", seq: 0 }]);
    socket.receive(ev("seeker_side", 1));
    await flush();
    expect(sub.cursors()).toEqual([{ stream: "seeker_side", seq: 0 }]);
  });

  test("a handler that throws closes the socket, and the same event comes again", async () => {
    log.fail = new Error("disk full");
    socket.receive(ev("seeker_side", 1));
    await flush();
    expect(socket.closedWith).not.toBeNull();
    expect(log.seqs).toEqual([]);
    r.time.advance(seconds(1));
    await flush();
    const second = await r.live();
    expect(second.frames("sub").at(-1)).toMatchObject({
      from: [{ stream: "seeker_side", seq: 0 }],
    });
    second.receive({
      t: "evs",
      game: "g1",
      s: "seeker_side",
      from: 1,
      items: [item(1)],
    });
    await flush();
    expect(log.seqs).toEqual([1]);
  });

  test("rebind drops the stream and continues after seq; resync asks the app", async () => {
    socket.receive({
      t: "rebind",
      game: "g1",
      stream: "hider_team",
      seq: 5,
      view: "hider_team",
    });
    socket.receive(ev("hider_team", 6));
    await flush();
    expect(log.rebinds).toEqual([{
      stream: "hider_team",
      seq: 5,
      view: "hider_team",
    }]);
    expect(log.seqs).toEqual([6]);

    log.resyncTo = 40;
    socket.receive({
      t: "resync",
      game: "g1",
      s: "seeker_side",
      reason: "cursor_ahead",
    });
    await flush();
    expect(log.resyncs).toEqual([{
      stream: "seeker_side",
      reason: "cursor_ahead",
    }]);
    const from = socket.frames("sub").at(-1)!["from"] as {
      stream: string;
      seq: number;
    }[];
    expect(from.find((c) => c.stream === "seeker_side")?.seq).toBe(40);
  });

  test("subEnd and a refused subscription end it for the handler", async () => {
    socket.receive({ t: "subEnd", game: "g1", reason: "left" });
    await flush();
    expect(log.ended).toEqual(["left"]);
    // Gone: a later event for it is ignored and a reconnect does not resubscribe.
    socket.receive(ev("seeker_side", 1));
    await flush();
    expect(log.seqs).toEqual([]);

    const other = new Log();
    r.client.subscribe("g2", handlerOf(other));
    const id = socket.frames("sub").at(-1)!["id"];
    socket.receive({ t: "err", id, code: "auth.forbidden" });
    await flush();
    expect(other.ended).toEqual(["forbidden"]);
    socket.end(1006);
    r.time.advance(seconds(1));
    const next = await r.live();
    expect(next.frames("sub")).toEqual([]);
  });

  test("locations go to the handler and are not events", async () => {
    socket.receive({
      t: "locs",
      game: "g1",
      items: [{ subject: "m1", at: iso(T0), lat: 1, lng: 2, acc: 5 }],
    });
    await flush();
    expect(log.locations).toHaveLength(1);
    expect(log.seqs).toEqual([]);
  });
});

describe("HTTP catch-up", () => {
  test("pages through the stream, then handles the live events queued behind it", async () => {
    const r = rig();
    const log = new Log();
    r.client.start();
    r.client.subscribe("g1", handlerOf(log), [{
      stream: "seeker_side",
      seq: 10,
    }]);
    const socket = await r.live();
    r.http.pages = [
      {
        stream: "seeker_side",
        items: [item(11), item(12)],
        head: 14,
        nextFrom: 12,
      },
      {
        stream: "seeker_side",
        items: [item(13), item(14)],
        head: 14,
        nextFrom: null,
      },
    ];
    socket.receive({
      t: "catchup",
      game: "g1",
      s: "seeker_side",
      from: 10,
      url: "/v1/games/g1/streams/seeker_side?from=10",
    });
    // Live events that arrive during the catch-up. 14 is covered by it.
    socket.receive(ev("seeker_side", 14));
    socket.receive(ev("seeker_side", 15));
    await flush();
    expect(r.http.pageCalls.map((c) => c.from)).toEqual([10, 12]);
    expect(log.seqs).toEqual([11, 12, 13, 14, 15]);
  });

  test("a 410 from the catch-up route turns into a resync", async () => {
    const r = rig();
    const log = new Log();
    r.client.start();
    r.client.subscribe("g1", handlerOf(log), [{
      stream: "seeker_side",
      seq: 1,
    }]);
    const socket = await r.live();
    r.http.failPage = new ApiProblemError({
      type: "x",
      status: 410,
      code: "stream.resync_required",
      params: {},
      requestId: "r",
    });
    socket.receive({
      t: "catchup",
      game: "g1",
      s: "seeker_side",
      from: 1,
      url: "/x",
    });
    await flush();
    expect(log.resyncs).toEqual([{
      stream: "seeker_side",
      reason: "too_far_behind",
    }]);
  });
});

describe("reconnecting", () => {
  test("backs off from 0.5 s to a 30 s cap, and a long-lived socket resets it", async () => {
    const r = rig();
    r.client.start();
    const waits: string[] = [];
    r.client.onState((s) => {
      if (s.kind === "waiting") {
        waits.push(s.retryAt.since(r.time.wall()).toString());
      }
    });
    for (let i = 0; i < 8; i++) {
      await flush();
      r.last().end(1006);
      r.time.advance(seconds(40));
    }
    expect(waits).toEqual([
      "PT0.5S",
      "PT1S",
      "PT2S",
      "PT4S",
      "PT8S",
      "PT16S",
      "PT30S",
      "PT30S",
    ]);
    await flush();
    const socket = await r.live();
    r.time.advance(seconds(6));
    socket.end(1006);
    expect(waits.at(-1)).toBe("PT0.5S");
  });

  test("jitter keeps the delay between half and all of the backoff", async () => {
    const low = rig({ random: 0 });
    low.client.start();
    await flush();
    low.last().end(1006);
    const state = low.client.state;
    expect(
      state.kind === "waiting" &&
        state.retryAt.since(low.time.wall()).toString(),
    )
      .toBe("PT0.25S");
  });

  test("silence for two heartbeats means a dead connection; pings keep it alive", async () => {
    const r = rig();
    r.client.start();
    const socket = await r.live();
    r.time.advance(seconds(40));
    socket.receive({ t: "ping", serverNow: iso(T0.add({ seconds: 40 })) });
    expect(socket.frames("pong")).toHaveLength(1);
    r.time.advance(seconds(40));
    expect(r.client.state.kind).toBe("live");
    r.time.advance(Temporal.Duration.from({ milliseconds: 5200 }));
    expect(r.client.state.kind).toBe("waiting");
    expect(socket.closedWith).not.toBeNull();
  });

  test("a ping is a clock sample", async () => {
    const r = rig();
    r.client.start();
    const socket = await r.live();
    r.time.advance(seconds(20));
    // The server clock ran 3 s ahead of this device's.
    socket.receive({ t: "ping", serverNow: iso(T0.add({ seconds: 23 })) });
    expect(r.http.serverClock.offset().toString()).toBe("PT3S");
  });

  test("4401 renews the token before the next try", async () => {
    const r = rig();
    r.client.start();
    const first = await r.live();
    expect(first.frames("hello")[0]).toMatchObject({ token: "t1" });
    first.end(4401, "token");
    r.time.advance(seconds(1));
    await flush();
    expect(r.http.accessTokenCalls).toEqual([undefined, "t1"]);
    r.last().open();
    expect(r.last().frames("hello")[0]).toMatchObject({ token: "t2" });
  });

  test("a session that cannot be renewed ends the client; transient failures retry", async () => {
    const r = rig();
    r.http.failAccess = new ApiProblemError({
      type: "x",
      status: 503,
      code: "server.unavailable",
      params: {},
      requestId: "r",
    });
    r.client.start();
    await flush();
    expect(r.client.state.kind).toBe("waiting");
    r.http.failAccess = new ApiProblemError({
      type: "x",
      status: 401,
      code: "auth.refresh_invalid",
      params: {},
      requestId: "r",
    });
    r.time.advance(seconds(1));
    await flush();
    expect(r.client.state).toEqual({ kind: "ended", reason: "signed_out" });
    r.time.advance(seconds(100));
    await flush();
    expect(r.sockets).toHaveLength(0);
  });

  test("4403 and 4426 end the client for good", async () => {
    const a = rig();
    a.client.start();
    (await a.live()).end(4403);
    expect(a.client.state).toEqual({ kind: "ended", reason: "forbidden" });
    const b = rig();
    b.client.start();
    (await b.live()).end(4426);
    expect(b.client.state).toEqual({ kind: "ended", reason: "client_too_old" });
    b.time.advance(seconds(100));
    await flush();
    expect(b.sockets).toHaveLength(1);
  });

  test("drain: unavailable, and the first retry waits for reconnectAfter", async () => {
    const r = rig();
    r.client.start();
    const socket = await r.live();
    socket.receive({
      t: "drain",
      expectedDowntime: "PT45S",
      reconnectAfter: "PT2S",
    });
    expect(r.client.state).toEqual({
      kind: "unavailable",
      expectedBack: T0.add({ seconds: 45 }),
    });
    socket.end(1001, "shutdown");
    r.time.advance(seconds(1));
    await flush();
    expect(r.sockets).toHaveLength(1);
    r.time.advance(seconds(2));
    await flush();
    expect(r.sockets).toHaveLength(2);
    // Still unavailable until the server answers.
    expect(r.client.state.kind).toBe("unavailable");
    (await r.live()).receive({ t: "ping", serverNow: iso(T0) });
    expect(r.client.state.kind).toBe("live");
  });

  test("networkChanged reconnects at once, without waiting for the backoff", async () => {
    const r = rig();
    r.client.start();
    await r.live();
    r.client.networkChanged();
    await flush();
    expect(r.sockets).toHaveLength(2);
    expect(r.sockets[0]!.closedWith).not.toBeNull();
  });

  test("stop closes the socket and nothing reconnects", async () => {
    const r = rig();
    r.client.start();
    const socket = await r.live();
    r.client.stop();
    expect(socket.closedWith?.code).toBe(1000);
    expect(r.client.state.kind).toBe("idle");
    expect(r.time.pending).toBe(0);
    r.time.advance(seconds(100));
    await flush();
    expect(r.sockets).toHaveLength(1);
  });

  test("signing out ends it, and signing in again reconnects", async () => {
    const r = rig();
    r.client.start();
    await r.live();
    r.http.signalAuth({ kind: "signed_out" });
    expect(r.client.state).toEqual({ kind: "ended", reason: "signed_out" });
    r.http.signalAuth({ kind: "signed_in", userId: "u", deviceId: "d" });
    await flush();
    expect(r.sockets).toHaveLength(2);
  });
});

describe("session", () => {
  test("reauth: refreshes over HTTP and sends the new token", async () => {
    const r = rig();
    r.client.start();
    const socket = await r.live();
    socket.receive({ t: "reauth" });
    await flush();
    expect(r.http.refreshCalls).toBe(1);
    expect(socket.frames("auth")).toEqual([{ t: "auth", token: "t2" }]);
  });

  test("a refresh someone else ran is passed on to the socket at once", async () => {
    const r = rig();
    r.client.start();
    const socket = await r.live();
    // The outbox refreshed after a 401, which revokes the socket's token.
    r.http.rotate();
    expect(socket.frames("auth")).toEqual([{ t: "auth", token: "t2" }]);
    // A later reauth renews from t2, the current token, and sends it once.
    socket.receive({ t: "reauth" });
    await flush();
    expect(socket.frames("auth")).toEqual([
      { t: "auth", token: "t2" },
      { t: "auth", token: "t3" },
    ]);
  });

  test("foreground and low-bandwidth reports", async () => {
    const r = rig();
    r.client.start();
    const socket = await r.live();
    r.client.setForeground(false);
    r.client.setForeground(true, true);
    expect(socket.frames("state").slice(1)).toEqual([
      { t: "state", fg: false },
      { t: "state", fg: true, low: true },
    ]);
  });
});

test("unknown or malformed frames are ignored", async () => {
  const r = rig();
  const log = vi.fn();
  r.client.start();
  const socket = await r.live();
  socket.receive({ t: "from-the-future" });
  socket.onmessage?.({ data: "not json" });
  socket.onmessage?.({ data: new ArrayBuffer(2) });
  await flush();
  expect(r.client.state.kind).toBe("live");
  void log;
});
