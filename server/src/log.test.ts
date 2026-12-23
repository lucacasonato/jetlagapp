import { assertEquals, assertMatch } from "@std/assert";
import { FakeClock } from "@jetlag/time";
import { Logger } from "./log.ts";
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
