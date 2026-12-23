import { assertEquals, assertRejects } from "@std/assert";
import { FakeClock } from "@jetlag/time";
import { Logger } from "../log.ts";
import { createApp } from "../server.ts";
import { openStorage } from "./open.ts";
import { storageReadiness } from "./readiness.ts";

function appFor(storage: ReturnType<typeof openStorage>) {
  const lines: Record<string, unknown>[] = [];
  const logger = new Logger({
    clock: new FakeClock(Temporal.Instant.from("2026-01-01T00:00:00Z")),
    sink: (line) => lines.push(JSON.parse(line)),
  });
  return {
    app: createApp({ logger, readiness: storageReadiness(storage) }),
    lines,
  };
}

const readyz = (app: ReturnType<typeof createApp>) =>
  app.handler(new Request("http://localhost/readyz"));

Deno.test("/readyz reports both databases ready", async () => {
  const storage = openStorage(":memory:");
  const { app } = appFor(storage);
  const res = await readyz(app);
  assertEquals(res.status, 200);
  assertEquals(await res.json(), {
    status: "ready",
    checks: { main_db: "ok", ephemeral_db: "ok" },
  });
  storage.close();
});

Deno.test("/readyz answers 503 when a database is closed", async () => {
  const storage = openStorage(":memory:");
  const { app, lines } = appFor(storage);
  storage.ephemeral.close();
  const res = await readyz(app);
  assertEquals(res.status, 503);
  assertEquals(await res.json(), {
    status: "unavailable",
    checks: { main_db: "ok", ephemeral_db: "fail" },
  });
  assertEquals(lines.map((l) => [l.event, l.check]), [[
    "readiness.check_failed",
    "ephemeral_db",
  ]]);
  storage.main.close();
});

Deno.test("/readyz answers 503 when the schema is not the expected version", async () => {
  const storage = openStorage(":memory:");
  const { app } = appFor(storage);
  storage.main.exec("PRAGMA user_version = 99");
  const res = await readyz(app);
  assertEquals(res.status, 503);
  assertEquals((await res.json()).checks.main_db, "fail");
  storage.close();
});

Deno.test("the check function throws on a closed database", async () => {
  const storage = openStorage(":memory:");
  const [main] = storageReadiness(storage);
  storage.main.close();
  await assertRejects(async () => await main.check());
  storage.ephemeral.close();
});
