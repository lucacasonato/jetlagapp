import { assert, assertEquals } from "@std/assert";
import { createRelay, parseHeaders } from "./relay.ts";

function setup(upstreamStatus = 200) {
  const received: { url: string; headers: Headers; body: string }[] = [];
  const relay = createRelay({
    upstream: "https://collector.example/",
    headers: { authorization: "Bearer k" },
    log: () => {},
    fetch: (input, init) => {
      received.push({
        url: String(input),
        headers: new Headers(init?.headers),
        body: String(init?.body),
      });
      return Promise.resolve(new Response(null, { status: upstreamStatus }));
    },
  });
  return { relay, received };
}

const body = JSON.stringify({
  resourceSpans: [{
    scopeSpans: [{
      spans: [{
        name: "GET",
        attributes: [{
          key: "url.query",
          value: { stringValue: "token=SECRET" },
        }],
      }],
    }],
  }],
});

const post = (path: string, init: RequestInit = {}) =>
  new Request(`http://127.0.0.1:4318${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
    ...init,
  });

Deno.test("forwards scrubbed JSON with the collector's headers", async () => {
  const { relay, received } = setup();
  const response = await relay(post("/v1/traces"));
  assertEquals(response.status, 200);
  assertEquals(received[0]!.url, "https://collector.example/v1/traces");
  assertEquals(received[0]!.headers.get("authorization"), "Bearer k");
  assert(!received[0]!.body.includes("SECRET"));
});

Deno.test("gzip bodies are read", async () => {
  const { relay, received } = setup();
  const gz = new Blob([body]).stream().pipeThrough(
    new CompressionStream("gzip"),
  );
  const response = await relay(
    new Request("http://127.0.0.1:4318/v1/traces", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "content-encoding": "gzip",
      },
      body: gz,
      // @ts-ignore Deno needs this for stream bodies.
      duplex: "half",
    }),
  );
  assertEquals(response.status, 200);
  assert(!received[0]!.body.includes("SECRET"));
});

Deno.test("protobuf is refused, never forwarded", async () => {
  const { relay, received } = setup();
  const response = await relay(
    post("/v1/traces", {
      headers: { "content-type": "application/x-protobuf" },
    }),
  );
  assertEquals(response.status, 415);
  assertEquals(received.length, 0);
});

Deno.test("other paths and methods are refused, bad JSON is a 400", async () => {
  const { relay, received } = setup();
  assertEquals((await relay(post("/v1/other"))).status, 404);
  assertEquals(
    (await relay(post("/v1/traces", { method: "PUT" }))).status,
    404,
  );
  assertEquals(
    (await relay(post("/v1/traces", { body: "{nope" }))).status,
    400,
  );
  assertEquals(received.length, 0);
});

Deno.test("the collector's status is passed on so the exporter can retry", async () => {
  assertEquals((await setup(429).relay(post("/v1/metrics"))).status, 429);
  assertEquals((await setup(503).relay(post("/v1/logs"))).status, 503);
  const down = createRelay({
    upstream: "https://collector.example",
    log: () => {},
    fetch: () => Promise.reject(new Error("down")),
  });
  assertEquals((await down(post("/v1/traces"))).status, 502);
});

Deno.test("failures are counted and logged once a minute, never forwarded", async () => {
  const lines: Record<string, unknown>[] = [];
  let at = Temporal.Instant.from("2026-12-23T10:00:00Z");
  let forwarded = 0;
  const relay = createRelay({
    upstream: "https://collector.example",
    fetch: () => {
      forwarded++;
      return Promise.resolve(new Response(null, { status: 400 }));
    },
    log: (line) => lines.push(JSON.parse(line)),
    now: () => at,
  });
  // The collector refuses JSON: every export fails.
  for (let i = 0; i < 5; i++) await relay(post("/v1/traces"));
  assertEquals(relay.failures, 5);
  assertEquals(lines.length, 1);
  assertEquals(lines[0]!["event"], "otlp_scrub.forward_failed");
  assertEquals(lines[0]!["reason"], "upstream_status");
  assertEquals(lines[0]!["status"], 400);
  assertEquals(lines[0]!["failures"], 1);
  at = at.add({ seconds: 61 });
  await relay(post("/v1/traces"));
  assertEquals(lines.length, 2);
  assertEquals(lines[1]!["failures"], 5);
  assertEquals(lines[1]!["totalFailures"], 6);
  // Only scrubbed bodies were ever sent.
  assertEquals(forwarded, 6);
  // Unsupported bodies are dropped and counted too.
  await relay(
    post("/v1/traces", {
      headers: { "content-type": "application/x-protobuf" },
    }),
  );
  assertEquals(relay.failures, 7);
  assertEquals(forwarded, 6);
});

Deno.test("OTEL_EXPORTER_OTLP_HEADERS format", () => {
  assertEquals(parseHeaders("a=1, b=x%20y,bad,c="), {
    a: "1",
    b: "x y",
    c: "",
  });
  assertEquals(parseHeaders(undefined), {});
});
