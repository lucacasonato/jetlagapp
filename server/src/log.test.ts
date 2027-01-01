import { assertEquals, assertMatch } from "@std/assert";
import { FakeClock } from "@jetlag/time";
import { Logger, safeErrorMessage } from "./log.ts";
import { scrubAttributes } from "./otel.ts";

function setup(level: "debug" | "info" | "warn" | "error" = "info") {
  const lines: Record<string, unknown>[] = [];
  const clock = new FakeClock(Temporal.Instant.from("2026-12-22T18:11:00.1Z"));
  const logger = new Logger({
    clock,
    level,
    sink: (line) => {
      assertEquals(line.includes("\n"), false);
      lines.push(JSON.parse(line));
    },
  });
  return { lines, logger, clock };
}

Deno.test("log lines are single-line JSON with an Instant timestamp", () => {
  const { lines, logger } = setup();
  logger.info("http.request", {
    method: "GET",
    route: "/v1/x",
    status: 200,
    duration: "PT0.012S",
  });
  assertEquals(lines.length, 1);
  assertEquals(lines[0].message, "http.request");
  assertEquals(lines[0].level, "info");
  assertEquals(lines[0].event, "http.request");
  assertEquals(lines[0].timestamp, "2026-12-22T18:11:00.100Z");
  assertEquals(lines[0].status, 200);
  assertEquals(lines[0].duration, "PT0.012S");
});

Deno.test("fields outside the allow-list are dropped and named", () => {
  const { lines, logger } = setup();
  logger.info("server.listening", {
    host: "h",
    port: 1,
    // deno-lint-ignore no-explicit-any
    ...({ email: "a@b.c", token: "secret" } as any),
  });
  assertEquals(lines[0].host, "h");
  assertEquals("email" in lines[0], false);
  assertEquals("token" in lines[0], false);
  assertEquals(lines[0].droppedFields, ["email", "token"]);
});

Deno.test("coordinate keys never reach the output", () => {
  const { lines, logger } = setup();
  logger.info("server.listening", {
    // deno-lint-ignore no-explicit-any jetlag/no-geo-in-logs
    ...({ lat: 47.1, lng: 8.5, "geo.point": 1 } as any),
  });
  assertEquals(lines[0].droppedFields, ["lat", "lng", "geo.point"]);
  assertEquals(JSON.stringify(lines[0]).includes("47.1"), false);

  // Nested objects are scrubbed too.
  logger.info("server.starting", {
    appEnv: "local",
    // deno-lint-ignore jetlag/no-geo-in-logs
    drivers: { idp: "dev", position: { lat: 1, lng: 2, ok: true } },
  });
  assertEquals(lines[1].drivers, { idp: "dev", position: { ok: true } });
});

Deno.test("levels below the minimum are skipped", () => {
  const { lines, logger } = setup("warn");
  logger.debug("server.draining");
  logger.info("server.draining");
  logger.warn("server.draining");
  logger.error("server.draining");
  assertEquals(lines.map((l) => l.level), ["warn", "error"]);
});

Deno.test("an explicit traceId is kept", () => {
  const { lines, logger } = setup();
  logger.info("server.draining", { traceId: "abc" });
  assertMatch(String(lines[0].traceId), /^abc$/);
});

Deno.test("span attribute scrubbing drops coordinates", () => {
  assertEquals(
    scrubAttributes({
      "game.id": "g1",
      "geo.lat": 1,
      "geo.query": "x",
      lat: 1,
      "point.lng": 2,
      "http.route": "/x",
    }),
    { "game.id": "g1", "http.route": "/x" },
  );
});

Deno.test("span attribute scrubbing cleans text, URLs and query attributes", () => {
  assertEquals(
    scrubAttributes({
      "url.full": "https://api.example/v1/x?token=abc&lat=35.1234567#f",
      "url.query": "token=abc",
      "user.email": "luca@example.com",
      "http.route": "/v1/games/{gameId}",
      "game.id": "g1",
      "retries": 3,
      "paths": ["/a?token=abcdefgh", "/b"],
    }),
    {
      "url.full": "https://api.example/v1/x",
      "user.email": "[email]",
      "http.route": "/v1/games/{gameId}",
      "game.id": "g1",
      "retries": 3,
      "paths": ["/a", "/b"],
    },
  );
});

Deno.test("an error message is logged as one short line with URLs cut to their path", () => {
  const { lines, logger } = setup();
  const error = new TypeError(
    "error sending request for url (https://user:pw@geofabrik.test/index-v1.json?token=abc&lat=45.1#x):\n  client error (Connect)",
    { cause: new Error("dns error: no record") },
  );
  logger.warn("map.region.index_failed", {
    errorName: error.name,
    errorMessage: safeErrorMessage(error),
  });
  assertEquals(
    lines[0].errorMessage,
    "error sending request for url (https://geofabrik.test/index-v1.json): client error (Connect): dns error: no record",
  );
  assertEquals("droppedFields" in lines[0], false);
});

Deno.test("an error message hides long tokens and is cut to 300 characters", () => {
  assertEquals(
    safeErrorMessage(new Error(`bad ${"a1B2".repeat(10)} header`)),
    "bad [token] header",
  );
  assertEquals(
    safeErrorMessage(new Error("connect to 203.0.113.7:443 for ada@x.test")),
    "connect to [ip]:443 for [email]",
  );
  const long = safeErrorMessage(new Error("word ".repeat(200)));
  assertEquals(long?.length, 300);
  assertEquals(long?.endsWith("…"), true);
  assertEquals(safeErrorMessage("not an error"), undefined);
  assertEquals(safeErrorMessage(new Error("  ")), undefined);
});
