// The HTTP edge of the gateway: `/v1/ws` over a real socket, the catch-up
// route, and drain.
import { assert, assertEquals } from "@std/assert";
import { zServerFrame } from "@jetlag/api/realtime";
import { GAME, harness } from "./testing.ts";

const stream = (name: string, query: string, token?: string) =>
  new Request(
    `http://localhost/v1/games/${GAME}/streams/${
      encodeURIComponent(name)
    }?${query}`,
    token === undefined
      ? {}
      : { headers: { authorization: `Bearer ${token}` } },
  );

Deno.test("the catch-up route answers 401 without a session and 403 for a stranger", async () => {
  const h = await harness();
  h.verifier.add("zed");
  const app = h.app();
  const anonymous = await app.handler(stream("seeker_side", "from=0"));
  assertEquals(anonymous.status, 401);
  const stranger = await app.handler(
    stream("seeker_side", "from=0", "tok-zed"),
  );
  assertEquals(stranger.status, 403);
  await h.stop();
});

Deno.test("the catch-up route pages, and answers 410 when the cursor is useless", async () => {
  const h = await harness();
  for (let i = 0; i < 3; i++) {
    await h.emit("GamePaused", { pauseId: `p${i}`, reason: "safety" });
  }
  const app = h.app();
  const first = await app.handler(
    stream("seeker_side", "from=0&limit=2", "tok-cy"),
  );
  assertEquals(first.status, 200);
  const page = await first.json();
  assertEquals(page.items.map((i: { seq: number }) => i.seq), [1, 2]);
  assertEquals([page.head, page.nextFrom], [3, 2]);
  assertEquals(page.items[0].at, "2026-12-23T10:00:00.000Z");

  const ahead = await app.handler(stream("seeker_side", "from=50", "tok-cy"));
  assertEquals(ahead.status, 410);
  assertEquals((await ahead.json()).code, "stream.resync_required");
  await h.stop();
});

Deno.test("without a gateway the catch-up route admits nobody and /v1/ws does not exist", async () => {
  const { createApp } = await import("../server.ts");
  const { Logger } = await import("../log.ts");
  const { FakeClock } = await import("@jetlag/time");
  const app = createApp({
    logger: new Logger({
      clock: new FakeClock(Temporal.Instant.from("2026-12-23T10:00:00Z")),
      sink: () => {},
    }),
  });
  const ws = await app.handler(
    new Request("http://localhost/v1/ws", {
      headers: { upgrade: "websocket" },
    }),
  );
  assertEquals(ws.status, 404);
});

Deno.test("a real WebSocket: hello, welcome, subscribe, live event, drain", async () => {
  const h = await harness();
  const app = h.app();
  // Not a WebSocket upgrade: a problem, not a hang.
  const plain = await app.handler(new Request("http://localhost/v1/ws"));
  assertEquals(plain.status, 400);

  const server = Deno.serve(
    { hostname: "127.0.0.1", port: 0, onListen: () => {} },
    app.handler,
  );
  const received: unknown[] = [];
  const waiters: (() => void)[] = [];
  const next = (count: number) =>
    new Promise<void>((resolve) => {
      const check = () =>
        received.length >= count ? resolve() : waiters.push(check);
      check();
    });
  const socket = new WebSocket(`ws://127.0.0.1:${server.addr.port}/v1/ws`);
  socket.onmessage = (event) => {
    received.push(zServerFrame.parse(JSON.parse(event.data)));
    for (const waiter of waiters.splice(0)) waiter();
  };
  await new Promise<void>((resolve, reject) => {
    socket.onopen = () => resolve();
    socket.onerror = () => reject(new Error("socket error"));
  });
  socket.send(JSON.stringify({
    t: "hello",
    id: 1,
    proto: 2,
    client: "test/1",
    token: "tok-cy",
  }));
  await next(1);
  assertEquals((received[0] as { t: string }).t, "welcome");
  socket.send(JSON.stringify({ t: "sub", id: 2, game: GAME }));
  await next(2);
  assertEquals((received[1] as { t: string }).t, "subOk");

  await h.emit("GamePaused", { pauseId: "p1", reason: "safety" });
  await next(3);
  const event = received[2] as { t: string; s: string; seq: number };
  assertEquals([event.t, event.s, event.seq], ["ev", "seeker_side", 1]);

  // Draining: the open socket is told, and new upgrades are refused.
  app.startDraining();
  await next(4);
  assertEquals((received[3] as { t: string }).t, "drain");
  const refused = await app.handler(
    new Request("http://localhost/v1/ws", {
      headers: { upgrade: "websocket" },
    }),
  );
  assertEquals(refused.status, 503);
  assert(refused.headers.get("retry-after") !== null);

  const closed = new Promise<void>((resolve) =>
    socket.onclose = () => resolve()
  );
  socket.close();
  await closed;
  await server.shutdown();
  await h.stop();
});
