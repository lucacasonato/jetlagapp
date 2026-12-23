// @jetlag/client (CLI-02a) against the real gateway: a real HTTP server, real
// WebSockets, the real visibility projection. The server clock is the
// harness's `SimTime`, the client's timers are real.
import {
  type ConnectionState,
  createHttpClient,
  type GameHandler,
  memoryTokenStore,
  RealtimeClient,
  type StoredSession,
} from "@jetlag/client";
import type { StreamItem } from "@jetlag/api/realtime";
import { assert, assertEquals } from "@std/assert";
import { GAME, type Harness, harness } from "./testing.ts";

const SEEKERS = "seeker_side";
const HIDERS = "hider_team";

interface Rig {
  h: Harness;
  server: Deno.HttpServer;
  base: string;
  wsUrl: string;
  close(): Promise<void>;
}

async function rig(): Promise<Rig> {
  const h = await harness();
  const server = Deno.serve(
    { hostname: "127.0.0.1", port: 0, onListen: () => {} },
    h.app().handler,
  );
  const port = server.addr.port;
  return {
    h,
    server,
    base: `http://127.0.0.1:${port}`,
    wsUrl: `ws://127.0.0.1:${port}/v1/ws`,
    async close() {
      await server.shutdown();
      await h.stop();
    },
  };
}

/** The harness accepts `tok-<name>` as an access token for `usr_<name>`. */
function sessionOf(name: string): StoredSession {
  return {
    userId: `usr_${name}`,
    deviceId: `${name}-dev`,
    accessToken: `tok-${name}`,
    accessExpiresAt: "2030-01-01T00:00:00.000Z",
    refreshToken: "refresh-unused",
    refreshExpiresAt: "2030-01-01T00:00:00.000Z",
  };
}

/** Sockets the client opened, which tests can cut or refuse. */
class Sockets {
  made: WebSocket[] = [];
  refuse = false;
  open = (url: string): WebSocket => {
    if (this.refuse) throw new Error("refused");
    const socket = new WebSocket(url);
    this.made.push(socket);
    return socket;
  };
  /** Closes the newest socket as a network drop would. */
  drop(): void {
    this.made.at(-1)!.close(4999, "drop");
  }
}

const FAST = {
  base: Temporal.Duration.from({ milliseconds: 5 }),
  cap: Temporal.Duration.from({ milliseconds: 20 }),
};

function connect(r: Rig, name: string) {
  const http = createHttpClient({
    baseUrl: r.base,
    client: "test/1",
    tokens: memoryTokenStore(sessionOf(name)),
  });
  const sockets = new Sockets();
  const rt = new RealtimeClient({
    url: r.wsUrl,
    client: "test/1",
    http,
    openSocket: sockets.open,
    backoff: FAST,
  });
  const states: ConnectionState[] = [];
  rt.onState((s) => states.push(s));
  return { http, rt, sockets, states };
}

/** Keeps what it is given and checks the order itself. */
class Recorder implements GameHandler {
  items = new Map<string, StreamItem[]>();
  resyncs: { stream: string; reason: string }[] = [];
  rebinds: { stream: string; seq: number; view: string }[] = [];
  views: string[] = [];
  resyncTo = 0;

  apply({ stream, items }: { stream: string; items: readonly StreamItem[] }) {
    const list = this.items.get(stream) ?? [];
    list.push(...items);
    this.items.set(stream, list);
  }
  resync(info: { stream: string; reason: string }) {
    this.resyncs.push(info);
    return Promise.resolve(this.resyncTo);
  }
  rebind(info: { stream: string; seq: number; view: string }) {
    this.rebinds.push(info);
  }
  subscribed(info: { view: string }) {
    this.views.push(info.view);
  }
  seqs(stream: string): number[] {
    return (this.items.get(stream) ?? []).map((i) => i.seq);
  }
}

const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);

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

const pause = (i: number) => ({ pauseId: `p${i}`, reason: "safety" });

Deno.test("subscribes, receives live events once and in order, and reports the view", async () => {
  const r = await rig();
  const { rt, states } = connect(r, "cy");
  const rec = new Recorder();
  rt.start();
  rt.subscribe(GAME, rec);
  await until("live", () => rt.state.kind === "live");
  await until("subscribed", () => rec.views.length === 1);
  assertEquals(rec.views, ["seeker_side"]);
  for (let i = 1; i <= 3; i++) await r.h.emit("GamePaused", pause(i));
  await until("3 events", () => rec.seqs(SEEKERS).length === 3);
  assertEquals(rec.seqs(SEEKERS), [1, 2, 3]);
  assertEquals(
    states.map((s) => s.kind).filter((k, i, all) => all[i - 1] !== k),
    ["connecting", "live"],
  );
  rt.stop();
  assertEquals(rt.state.kind, "idle");
  await r.close();
});

Deno.test("a dropped socket resumes from its cursors: nothing missed, nothing twice", async () => {
  const r = await rig();
  const { rt, sockets } = connect(r, "cy");
  const rec = new Recorder();
  rt.start();
  const sub = rt.subscribe(GAME, rec);
  await until("subscribed", () => rec.views.length === 1);
  for (let i = 1; i <= 3; i++) await r.h.emit("GamePaused", pause(i));
  await until("3 events", () => rec.seqs(SEEKERS).length === 3);

  // The network goes away: the socket drops and new ones are refused, while
  // the game goes on.
  sockets.refuse = true;
  sockets.drop();
  await until("waiting", () => rt.state.kind === "waiting");
  for (let i = 4; i <= 9; i++) await r.h.emit("GamePaused", pause(i));
  sockets.refuse = false;
  await until("9 events", () => rec.seqs(SEEKERS).length === 9);
  assertEquals(rec.seqs(SEEKERS), range(1, 9));

  // And once more, while events keep arriving during the reconnect.
  sockets.drop();
  for (let i = 10; i <= 14; i++) await r.h.emit("GamePaused", pause(i));
  await until("14 events", () => rec.seqs(SEEKERS).length === 14);
  await new Promise((resolve) => setTimeout(resolve, 50));
  assertEquals(rec.seqs(SEEKERS), range(1, 14));
  assertEquals(sub.cursors().find((c) => c.stream === SEEKERS)?.seq, 14);
  assert(sockets.made.length >= 3);
  rt.stop();
  await r.close();
});

Deno.test("a restart resumes from the cursors the app stored", async () => {
  const r = await rig();
  for (let i = 1; i <= 5; i++) await r.h.emit("GamePaused", pause(i));
  const { rt } = connect(r, "cy");
  const rec = new Recorder();
  rt.start();
  rt.subscribe(GAME, rec, [{ stream: SEEKERS, seq: 3 }]);
  await until("2 events", () => rec.seqs(SEEKERS).length === 2);
  assertEquals(rec.seqs(SEEKERS), [4, 5]);
  rt.stop();
  await r.close();
});

Deno.test("more than 200 events behind: caught up over HTTP, then live, with no gap", async () => {
  const r = await rig();
  const { rt, sockets } = connect(r, "cy");
  const rec = new Recorder();
  rt.start();
  rt.subscribe(GAME, rec);
  await until("subscribed", () => rec.views.length === 1);
  await r.h.emit("GamePaused", pause(0));
  await until("1 event", () => rec.seqs(SEEKERS).length === 1);

  sockets.refuse = true;
  sockets.drop();
  await until("waiting", () => rt.state.kind === "waiting");
  for (let i = 1; i <= 250; i++) await r.h.emit("GamePaused", pause(i));
  sockets.refuse = false;
  await until("251 events", () => rec.seqs(SEEKERS).length === 251);
  await r.h.emit("GamePaused", pause(251));
  await until("252 events", () => rec.seqs(SEEKERS).length === 252);
  await new Promise((resolve) => setTimeout(resolve, 50));
  assertEquals(rec.seqs(SEEKERS), range(1, 252));
  rt.stop();
  await r.close();
});

Deno.test("a cursor ahead of the stream asks the app to resync, then continues", async () => {
  const r = await rig();
  await r.h.emit("GamePaused", pause(1));
  const { rt } = connect(r, "cy");
  const rec = new Recorder();
  rec.resyncTo = 1;
  rt.start();
  rt.subscribe(GAME, rec, [{ stream: SEEKERS, seq: 99 }]);
  await until("resync", () => rec.resyncs.length === 1);
  assertEquals(rec.resyncs[0], { stream: SEEKERS, reason: "cursor_ahead" });
  await r.h.emit("GamePaused", pause(2));
  await until("event 2", () => rec.seqs(SEEKERS).length === 1);
  assertEquals(rec.seqs(SEEKERS), [2]);
  rt.stop();
  await r.close();
});

Deno.test("a cursor on another viewer class is rebound", async () => {
  const r = await rig();
  const { rt } = connect(r, "cy");
  const rec = new Recorder();
  rt.start();
  const sub = rt.subscribe(GAME, rec, [{ stream: HIDERS, seq: 7 }]);
  await until("rebind", () => rec.rebinds.length === 1);
  assertEquals(rec.rebinds[0], {
    stream: SEEKERS,
    seq: 0,
    view: "seeker_side",
  });
  await r.h.emit("GamePaused", pause(1));
  await until("event", () => rec.seqs(SEEKERS).length === 1);
  assertEquals(sub.cursors().find((c) => c.stream === SEEKERS)?.seq, 1);
  rt.stop();
  await r.close();
});

Deno.test("drain: reports unavailable and does not reconnect before the announced delay", async () => {
  const r = await rig();
  const { rt, sockets } = connect(r, "cy");
  const states: ConnectionState[] = [];
  rt.onState((s) => states.push(s));
  const rec = new Recorder();
  rt.start();
  rt.subscribe(GAME, rec);
  await until("subscribed", () => rec.views.length === 1);
  assertEquals(sockets.made.length, 1);

  r.h.gateway.drain({
    expectedDowntime: Temporal.Duration.from({ seconds: 30 }),
    reconnectAfter: Temporal.Duration.from({ milliseconds: 300 }),
  });
  await until("unavailable", () => rt.state.kind === "unavailable");
  const drained = performance.now();
  r.h.gateway.shutdown();
  // The gateway refuses new sockets while it drains, as the server does until
  // it is replaced. The client keeps saying so instead of flapping.
  await until("a second socket", () => sockets.made.length >= 2);
  assert(
    performance.now() - drained >= 250,
    "the first retry waits for reconnectAfter",
  );
  assertEquals(rt.state.kind, "unavailable");
  assert(states.every((s) => s.kind !== "waiting"));
  rt.stop();
  await r.close();
});

Deno.test("a revoked session ends the client instead of looping", async () => {
  const r = await rig();
  const { rt } = connect(r, "cy");
  const rec = new Recorder();
  rt.start();
  rt.subscribe(GAME, rec);
  await until("subscribed", () => rec.views.length === 1);
  r.h.gateway.revokeUser("usr_cy");
  await until("ended", () => rt.state.kind === "ended");
  assertEquals(rt.state, { kind: "ended", reason: "forbidden" });
  rt.stop();
  await r.close();
});

Deno.test("the server clock offset comes from welcome and pings, as a Temporal.Duration", async () => {
  const r = await rig();
  // A device whose clock runs 7 s behind the server's.
  const skew = Temporal.Duration.from({ seconds: 7 });
  const http = createHttpClient({
    baseUrl: r.base,
    client: "test/1",
    tokens: memoryTokenStore(sessionOf("cy")),
    local: {
      wall: () => r.h.sim.clock.now().subtract(skew),
      mono: () =>
        Temporal.Duration.from({
          microseconds: Math.round(performance.now() * 1000),
        }),
    },
  });
  assertEquals(http.serverClock.status(), "unverified");
  const rt = new RealtimeClient({
    url: r.wsUrl,
    client: "test/1",
    http,
    backoff: FAST,
  });
  rt.start();
  await until("live", () => rt.state.kind === "live");
  assertEquals(http.serverClock.status(), "verified");
  const near = (d: Temporal.Duration, want: Temporal.Duration) =>
    Math.abs(d.subtract(want).total({ unit: "millisecond" })) < 500;
  assert(http.serverClock.offset() instanceof Temporal.Duration);
  assert(near(http.serverClock.offset(), skew), "offset is about +7 s");

  // The server's clock moves 20 s and pings. Local time did not, so the
  // estimate follows the server.
  await r.h.sim.advance(Temporal.Duration.from({ seconds: 20 }));
  await until("ping used", () =>
    near(
      http.serverClock.now().since(r.h.sim.clock.now()),
      Temporal.Duration.from({ seconds: 0 }),
    ));
  // An HTTP exchange is a sample too: `GET /v1/server/status`.
  await http.syncClock();
  assert(
    near(
      http.serverClock.now().since(r.h.sim.clock.now()),
      Temporal.Duration.from({ seconds: 0 }),
    ),
  );
  rt.stop();
  await r.close();
});

Deno.test("the foreground state is reported to the server", async () => {
  const r = await rig();
  const { rt } = connect(r, "cy");
  rt.start();
  await until("live", () => rt.state.kind === "live");
  // The gateway decides push from it: foreground only if the device answers a ping.
  const foreground = async (want: boolean) => {
    const started = performance.now();
    while (await r.h.gateway.foreground("cy-dev") !== want) {
      if (performance.now() - started > 3000) {
        throw new Error(`foreground never became ${want}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  };
  await foreground(true);
  rt.setForeground(false);
  await foreground(false);
  rt.setForeground(true);
  await foreground(true);
  rt.stop();
  await r.close();
});
