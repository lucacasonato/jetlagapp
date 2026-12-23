import { assert, assertEquals } from "@std/assert";
import {
  type BuildRequest,
  type BuildSummary,
  parseEventLine,
} from "@jetlag/maps-protocol";
import { createHandler } from "./http.ts";
import { type BuildRunner, JobManager } from "./jobs.ts";
import { silentLogger } from "./log.ts";
import { testRequest } from "./testing.ts";

const TOKEN = "test-token-0123456789";

const SUMMARY: BuildSummary = {
  mapVersionId: `mv_${"a".repeat(64)}` as BuildSummary["mapVersionId"],
  manifestPath: `maps/pm/mv_${"a".repeat(64)}/${"b".repeat(64)}.manifest.json`,
  manifestSha256: "b".repeat(64),
  cached: false,
  stationCount: 0,
  gameDataBytes: 1,
  basemapBytes: 2,
};

function setup() {
  const runs: BuildRequest[] = [];
  const run: BuildRunner = (request, emit) => {
    runs.push(request);
    emit({ type: "step.started", step: "snapshot", index: 1, count: 7 });
    emit({
      type: "step.finished",
      step: "snapshot",
      cached: false,
      duration: "PT1S",
    });
    return Promise.resolve(SUMMARY);
  };
  const jobs = new JobManager({
    run,
    now: () => Temporal.Instant.from("2026-12-23T12:00:00Z"),
    logger: silentLogger,
    concurrency: 1,
  });
  const handler = createHandler({
    jobs,
    token: TOKEN,
    keepAlive: Temporal.Duration.from({ milliseconds: 50 }),
  });
  const call = (path: string, init: RequestInit = {}, token = TOKEN) =>
    handler(
      new Request(`http://pipeline.test${path}`, {
        ...init,
        headers: {
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...(init.body ? { "content-type": "application/json" } : {}),
        },
      }),
    );
  return { runs, call, jobs };
}

Deno.test("health routes need no token", async () => {
  const { call } = setup();
  assertEquals((await call("/healthz", {}, "")).status, 200);
  assertEquals((await call("/readyz", {}, "")).status, 200);
});

Deno.test("job routes need the token", async () => {
  const { call } = setup();
  const request = await testRequest();
  const post = (token: string) =>
    call("/v1/jobs", { method: "POST", body: JSON.stringify(request) }, token);
  assertEquals((await post("")).status, 401);
  assertEquals((await post("wrong-token-0123456789")).status, 401);
  assertEquals((await post(TOKEN)).status, 202);
});

Deno.test("submit is idempotent and the stream replays", async () => {
  const { call, runs } = setup();
  const request = await testRequest();
  const body = JSON.stringify(request);

  const first = await call("/v1/jobs", { method: "POST", body });
  assertEquals(first.status, 202);
  assertEquals((await first.json()).created, true);
  const second = await call("/v1/jobs", { method: "POST", body });
  assertEquals(second.status, 200);
  assertEquals((await second.json()).created, false);

  const stream = await call(`/v1/jobs/${request.inputHash}/events`);
  assertEquals(stream.headers.get("content-type"), "application/x-ndjson");
  const events = (await stream.text()).split("\n").map(parseEventLine)
    .filter((e) => e !== null);
  assertEquals(events.map((e) => e.type), [
    "job.queued",
    "step.started",
    "step.finished",
    "job.succeeded",
  ]);
  assertEquals(runs.length, 1);

  const after = await call(`/v1/jobs/${request.inputHash}/events?after=3`);
  const rest = (await after.text()).split("\n").filter(Boolean);
  assertEquals(rest.length, 1);
  assertEquals(parseEventLine(rest[0]!)?.type, "job.succeeded");

  const status = await (await call(`/v1/jobs/${request.inputHash}`)).json();
  assertEquals(status.state, "succeeded");
  assertEquals(status.lastSeq, 4);
  assertEquals(status.result, SUMMARY);
});

Deno.test("a request with the wrong hash or shape is refused", async () => {
  const { call, runs } = setup();
  const request = await testRequest();
  const post = (body: unknown) =>
    call("/v1/jobs", { method: "POST", body: JSON.stringify(body) });

  const wrongHash = await post({ ...request, inputHash: "0".repeat(64) });
  assertEquals(wrongHash.status, 400);
  assertEquals((await wrongHash.json()).code, "input.hash_mismatch");
  const badShape = await post({ ...request, inputs: { region: "x" } });
  assertEquals(badShape.status, 400);
  assertEquals((await badShape.json()).code, "input.invalid");
  const notJson = await call("/v1/jobs", { method: "POST", body: "{" });
  assertEquals(notJson.status, 400);
  assertEquals(runs.length, 0);
});

Deno.test("unknown jobs and routes are 404", async () => {
  const { call } = setup();
  assertEquals((await call(`/v1/jobs/${"0".repeat(64)}`)).status, 404);
  assertEquals((await call(`/v1/jobs/${"0".repeat(64)}/events`)).status, 404);
  assertEquals((await call("/v1/jobs/not-a-hash")).status, 404);
  assertEquals((await call("/nope", {}, "")).status, 404);
});

Deno.test("an open stream gets keep-alive lines while a job waits", async () => {
  const jobs = new JobManager({
    run: () => new Promise(() => {}),
    now: () => Temporal.Instant.from("2026-12-23T12:00:00Z"),
    logger: silentLogger,
    concurrency: 1,
  });
  const handler = createHandler({
    jobs,
    token: TOKEN,
    keepAlive: Temporal.Duration.from({ milliseconds: 20 }),
  });
  const request = await testRequest();
  jobs.submit(request);
  const abort = new AbortController();
  const response = await handler(
    new Request(`http://pipeline.test/v1/jobs/${request.inputHash}/events`, {
      headers: { authorization: `Bearer ${TOKEN}` },
      signal: abort.signal,
    }),
  );
  const reader = response.body!.getReader();
  const text = new TextDecoder();
  let received = "";
  while (!received.includes("\n\n") && received.length < 10_000) {
    const { value, done } = await reader.read();
    if (done) break;
    received += text.decode(value);
  }
  // The queued event, then at least one blank keep-alive line.
  assert(received.startsWith("{"));
  assert(received.includes("\n\n"));
  abort.abort();
  await reader.cancel();
});
