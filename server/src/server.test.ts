import { assertEquals } from "@std/assert";
import { FakeClock } from "@jetlag/time";
import { parseConfig } from "./config.ts";
import { Logger } from "./log.ts";
import { createApp, type ReadinessCheck } from "./server.ts";
import { startServer } from "./start.ts";

function setup(readiness: ReadinessCheck[] = []) {
  const lines: Record<string, unknown>[] = [];
  const logger = new Logger({
    clock: new FakeClock(Temporal.Instant.from("2026-01-01T00:00:00Z")),
    sink: (line) => lines.push(JSON.parse(line)),
  });
  return { app: createApp({ logger, readiness }), lines };
}

const get = (path: string, method = "GET") =>
  new Request(`http://localhost${path}`, { method });

Deno.test("dev routes only exist when the app is given them", async () => {
  const { app } = setup();
  assertEquals((await app.handler(get("/internal/dev/clock"))).status, 404);
});

Deno.test("/healthz is ok and not logged", async () => {
  const { app, lines } = setup();
  const res = await app.handler(get("/healthz"));
  assertEquals(res.status, 200);
  assertEquals(await res.json(), { status: "ok" });
  assertEquals(lines, []);
});

Deno.test("/healthz stays ok while draining", async () => {
  const { app } = setup();
  app.startDraining();
  assertEquals((await app.handler(get("/healthz"))).status, 200);
});

Deno.test("/readyz is ready when every check passes", async () => {
  const { app } = setup([{ name: "a", check: () => {} }]);
  const res = await app.handler(get("/readyz"));
  assertEquals(res.status, 200);
  assertEquals(await res.json(), { status: "ready", checks: { a: "ok" } });
});

Deno.test("/readyz is 503 when a check fails, and names it", async () => {
  const { app, lines } = setup([
    { name: "a", check: () => {} },
    {
      name: "db",
      check: () => {
        throw new Error("secret detail");
      },
    },
  ]);
  const res = await app.handler(get("/readyz"));
  assertEquals(res.status, 503);
  assertEquals(await res.json(), {
    status: "unavailable",
    checks: { a: "ok", db: "fail" },
  });
  assertEquals(lines[0].event, "readiness.check_failed");
  assertEquals(lines[0].check, "db");
  assertEquals(JSON.stringify(lines).includes("secret detail"), false);
});

Deno.test("/readyz is 503 once draining", async () => {
  const { app } = setup();
  app.startDraining();
  const res = await app.handler(get("/readyz"));
  assertEquals(res.status, 503);
  assertEquals(await res.json(), { status: "draining" });
});

Deno.test("health routes reject writes", async () => {
  const { app } = setup();
  assertEquals((await app.handler(get("/healthz", "POST"))).status, 405);
});

Deno.test("unknown paths are 404 and logged without the path", async () => {
  const { app, lines } = setup();
  const res = await app.handler(get("/invite/SECRET-TOKEN"));
  assertEquals(res.status, 404);
  assertEquals(lines.length, 1);
  assertEquals(lines[0].event, "http.request");
  assertEquals(lines[0].route, "unmatched");
  assertEquals(lines[0].status, 404);
  assertEquals(JSON.stringify(lines).includes("SECRET-TOKEN"), false);
});

Deno.test("startServer listens, serves health, and drains on shutdown", async () => {
  const lines: string[] = [];
  const config = parseConfig({ APP_ENV: "test", HOST: "127.0.0.1", PORT: "0" });
  const server = startServer(config, { sink: (l) => lines.push(l) });
  const base = `http://127.0.0.1:${server.port}`;
  const health = await fetch(`${base}/healthz`);
  assertEquals(health.status, 200);
  await health.body?.cancel();
  const ready = await fetch(`${base}/readyz`);
  assertEquals(ready.status, 200);
  await ready.body?.cancel();
  await server.shutdown();
  assertEquals(
    lines.map((l) => JSON.parse(l).event),
    [
      "server.starting",
      "server.listening",
      "server.draining",
      "server.drained",
      "server.stopped",
    ],
  );
});
