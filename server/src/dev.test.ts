import { assertEquals } from "@std/assert";
import { FakeClock } from "@jetlag/time";
import { DevRoutes } from "./dev.ts";
import { MemoryBlobStore } from "./drivers/blob.ts";
import { DevPresignedStore } from "./maps/dev-access.ts";
import { SimTime } from "./game/time-source.ts";

const START = Temporal.Instant.from("2026-06-01T12:00:00Z");

function setup(withSim = true) {
  const sim = new SimTime(START);
  const clock = withSim ? sim.clock : new FakeClock(START);
  const routes = new DevRoutes({ clock, sim: withSim ? sim : undefined });
  const call = async (method: string, path: string, body?: string) => {
    const response = await routes.handle(
      new Request(`http://localhost${path}`, { method, body }),
    );
    // deno-lint-ignore no-explicit-any
    const parsed: any = await response?.json();
    return { status: response?.status, body: parsed };
  };
  return { sim, call, routes };
}

Deno.test("clock: reads, advances and moves to an instant", async () => {
  const { sim, call } = setup();
  assertEquals((await call("GET", "/internal/dev/clock")).body, {
    driver: "sim",
    now: "2026-06-01T12:00:00.000Z",
  });
  const advanced = await call(
    "POST",
    "/internal/dev/clock",
    JSON.stringify({ advance: "PT30M" }),
  );
  assertEquals(advanced.body.now, "2026-06-01T12:30:00.000Z");
  assertEquals(sim.clock.now().toString(), "2026-06-01T12:30:00Z");
  const moved = await call(
    "POST",
    "/internal/dev/clock",
    JSON.stringify({ to: "2026-06-01T13:00:00Z" }),
  );
  assertEquals(moved.body.now, "2026-06-01T13:00:00.000Z");
});

Deno.test("clock: refuses calendar units, going back and bad bodies", async () => {
  const { call } = setup();
  for (
    const body of [
      '{"advance":"P1D"}',
      '{"advance":"-PT1M"}',
      '{"advance":"nope"}',
      '{"to":"2020-01-01T00:00:00Z"}',
      "{}",
      "not json",
    ]
  ) {
    const result = await call("POST", "/internal/dev/clock", body);
    assertEquals([body, result.status], [body, 400]);
  }
  assertEquals((await call("PUT", "/internal/dev/clock")).status, 405);
});

Deno.test("clock: advancing needs CLOCK=sim", async () => {
  const { call } = setup(false);
  assertEquals(
    (await call("GET", "/internal/dev/clock")).body.driver,
    "system",
  );
  const result = await call(
    "POST",
    "/internal/dev/clock",
    '{"advance":"PT1M"}',
  );
  assertEquals(result.status, 409);
  assertEquals(result.body.code, "dev.clock_not_sim");
});

Deno.test("probe: stores reports, lists them and clears them", async () => {
  const { call } = setup();
  const first = await call(
    "POST",
    "/internal/dev/probe",
    JSON.stringify({ platform: "ios", state: "api reachable" }),
  );
  assertEquals(first.status, 201);
  assertEquals(first.body.seq, 1);
  assertEquals(
    (await call("POST", "/internal/dev/probe", '{"platform":1}')).status,
    400,
  );
  const listed = await call("GET", "/internal/dev/probe");
  assertEquals(listed.body.probes.length, 1);
  assertEquals(listed.body.probes[0].receivedAt, "2026-06-01T12:00:00.000Z");
  assertEquals((await call("DELETE", "/internal/dev/probe")).body, {
    probes: [],
  });
});

Deno.test("probe: keeps the newest 200 and trims long fields", async () => {
  const { call } = setup();
  for (let i = 0; i < 205; i++) {
    await call(
      "POST",
      "/internal/dev/probe",
      JSON.stringify({ platform: "web", state: "x".repeat(300) }),
    );
  }
  const { probes } = (await call("GET", "/internal/dev/probe")).body;
  assertEquals(probes.length, 200);
  assertEquals(probes[0].seq, 6);
  assertEquals(probes[0].state.length, 200);
});

Deno.test("other paths are not dev routes", async () => {
  const { routes } = setup();
  assertEquals(
    await routes.handle(new Request("http://localhost/internal/dev/other")),
    null,
  );
});

Deno.test("maps: the local access links read the maps store, with ranges", async () => {
  const sim = new SimTime(START);
  const inner = new MemoryBlobStore();
  await inner.put("maps/v1/a b.bin", new Uint8Array([1, 2, 3, 4, 5]));
  const store = new DevPresignedStore(inner, sim.clock);
  const routes = new DevRoutes({ clock: sim.clock, sim, maps: store });
  const { url, expiresAt } = await store.presignGet("maps/v1/a b.bin", {
    expires: Temporal.Duration.from({ hours: 48 }),
    signedAt: START,
  });
  assertEquals(url, "/internal/dev/maps/maps/v1/a%20b.bin");
  assertEquals(expiresAt.toString(), "2026-06-03T12:00:00Z");
  const whole = await routes.handle(new Request(`http://localhost${url}`));
  assertEquals(whole?.status, 200);
  assertEquals([...new Uint8Array(await whole!.arrayBuffer())], [
    1,
    2,
    3,
    4,
    5,
  ]);
  const part = await routes.handle(
    new Request(`http://localhost${url}`, { headers: { range: "bytes=1-2" } }),
  );
  assertEquals(part?.status, 206);
  assertEquals(part?.headers.get("content-range"), "bytes 1-2/5");
  assertEquals([...new Uint8Array(await part!.arrayBuffer())], [2, 3]);
  const missing = await routes.handle(
    new Request("http://localhost/internal/dev/maps/nope"),
  );
  assertEquals(missing?.status, 404);
  // Without a maps store the route is not there.
  const none = new DevRoutes({ clock: sim.clock, sim });
  assertEquals(await none.handle(new Request(`http://localhost${url}`)), null);
});
