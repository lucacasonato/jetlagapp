import { assert, assertEquals, assertRejects } from "@std/assert";
import type {
  BuildEvent,
  BuildRequest,
  BuildSummary,
} from "@jetlag/maps-protocol";
import { BuildFailure, StepFailure } from "./errors.ts";
import { type BuildRunner, DrainingError, JobManager } from "./jobs.ts";
import { silentLogger } from "./log.ts";
import { TEST_INPUTS, testRequest } from "./testing.ts";

const SUMMARY: BuildSummary = {
  mapVersionId: `mv_${"a".repeat(64)}` as BuildSummary["mapVersionId"],
  manifestPath: `maps/pm/mv_${"a".repeat(64)}/${"b".repeat(64)}.manifest.json`,
  manifestSha256: "b".repeat(64),
  cached: false,
  stationCount: 0,
  gameDataBytes: 1,
  basemapBytes: 2,
};

/** A runner that waits for `release()` (one per run) and then succeeds or fails. */
function gatedRunner() {
  const runs: BuildRequest[] = [];
  const outcomes: (Error | undefined)[] = [];
  const waiting: ((outcome: Error | undefined) => void)[] = [];
  const next = () =>
    new Promise<Error | undefined>((resolve) => {
      if (outcomes.length > 0) resolve(outcomes.shift());
      else waiting.push(resolve);
    });
  const runner: BuildRunner = async (request, emit) => {
    runs.push(request);
    emit({ type: "step.started", step: "snapshot", index: 1, count: 7 });
    const outcome = await next();
    if (outcome) throw outcome;
    emit({
      type: "step.finished",
      step: "snapshot",
      cached: false,
      duration: "PT1S",
    });
    return SUMMARY;
  };
  const release = (outcome?: Error) => {
    const resolve = waiting.shift();
    if (resolve) resolve(outcome);
    else outcomes.push(outcome);
  };
  return { runner, runs, release };
}

function manager(run: BuildRunner, concurrency = 1) {
  let n = 0;
  return new JobManager({
    run,
    now: () =>
      Temporal.Instant.from("2026-12-23T12:00:00Z").add({ seconds: n++ }),
    logger: silentLogger,
    concurrency,
  });
}

async function collect(
  stream: AsyncGenerator<BuildEvent | null>,
): Promise<BuildEvent[]> {
  const out: BuildEvent[] = [];
  for await (const e of stream) if (e) out.push(e);
  return out;
}

Deno.test("the same input hash returns the same job", async () => {
  const { runner, runs, release } = gatedRunner();
  const jobs = manager(runner);
  const request = await testRequest();
  const first = jobs.submit(request);
  assertEquals(first.created, true);
  assertEquals(first.status.state, "queued");

  // Same inputs, another build id: the first job stays.
  const second = jobs.submit({ ...request, buildId: "mb_other" });
  assertEquals(second.created, false);
  assertEquals(second.status.buildId, "mb_test");

  release();
  const events = await collect(jobs.events(request.inputHash, 0));
  assertEquals(runs.length, 1);
  assertEquals(events.map((e) => e.type), [
    "job.queued",
    "step.started",
    "step.finished",
    "job.succeeded",
  ]);
  assertEquals(events.map((e) => e.seq), [1, 2, 3, 4]);
  assert(events.every((e) => e.buildId === "mb_test" && e.attempt === 1));

  // A finished job answers from memory.
  const third = jobs.submit(request);
  assertEquals(third.created, false);
  assertEquals(third.status.state, "succeeded");
  assertEquals(third.status.result, SUMMARY);
  assertEquals(runs.length, 1);
});

Deno.test("a stream continues after the last seq it saw", async () => {
  const { runner, release } = gatedRunner();
  const jobs = manager(runner);
  const request = await testRequest();
  jobs.submit(request);

  const live = collect(jobs.events(request.inputHash, 2));
  release();
  const tail = await live;
  assertEquals(tail.map((e) => e.seq), [3, 4]);
  assertEquals(await collect(jobs.events(request.inputHash, 4)), []);
});

Deno.test("a job that failed for good is not run again when submitted again", async () => {
  const { runner, runs, release } = gatedRunner();
  const jobs = manager(runner);
  const request = await testRequest();
  jobs.submit(request);
  release(
    new StepFailure("extract", new BuildFailure("map.too_large", { a: 1 })),
  );
  await collect(jobs.events(request.inputHash, 0));
  // The same inputs fail the same way: the failed job comes back, no attempt.
  const again = jobs.submit(request);
  assertEquals(again.created, false);
  assertEquals(again.status.state, "failed");
  assertEquals(again.status.attempt, 1);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assertEquals(runs.length, 1);
});

Deno.test("a failed job reports the step and runs again when submitted again", async () => {
  const { runner, runs, release } = gatedRunner();
  const jobs = manager(runner);
  const request = await testRequest();
  jobs.submit(request);

  release(
    new StepFailure("snapshot", new BuildFailure("tool.failed", { a: 1 })),
  );
  const first = await collect(jobs.events(request.inputHash, 0));
  const failed = first.at(-1)!;
  assert(failed.type === "job.failed");
  assertEquals(failed.step, "snapshot");
  assertEquals(failed.code, "tool.failed");
  assertEquals(failed.params, { a: 1 });
  assert(failed.logId.length > 0);
  assertEquals(jobs.status(request.inputHash)?.state, "failed");

  const retry = jobs.submit(request);
  assertEquals(retry.created, true);
  assertEquals(retry.status.attempt, 2);
  release();
  // A replay from the start passes the first attempt's failure and ends with the retry's success.
  const all = await collect(jobs.events(request.inputHash, 0));
  assertEquals(all.at(-1)?.type, "job.succeeded");
  assertEquals(all.at(-1)?.attempt, 2);
  assertEquals(all.filter((e) => e.type === "job.failed").length, 1);
  assertEquals(all.map((e) => e.seq), all.map((_, i) => i + 1));
  assertEquals(runs.length, 2);
});

Deno.test("an unknown error becomes an internal failure with a log id", async () => {
  const { runner, release } = gatedRunner();
  const jobs = manager(runner);
  const request = await testRequest();
  jobs.submit(request);
  release(new Error("secret detail"));
  const events = await collect(jobs.events(request.inputHash, 0));
  const failed = events.at(-1)!;
  assert(failed.type === "job.failed");
  assertEquals(failed.code, "internal");
  assertEquals(JSON.stringify(failed).includes("secret"), false);
});

Deno.test("builds beyond the concurrency wait in the queue", async () => {
  const { runner, runs, release } = gatedRunner();
  const jobs = manager(runner, 1);
  const a = await testRequest(TEST_INPUTS, "mb_a");
  const b = await testRequest(
    { ...TEST_INPUTS, basemapBuild: "20261223" },
    "mb_b",
  );
  jobs.submit(a);
  jobs.submit(b);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assertEquals(runs.map((r) => r.buildId), ["mb_a"]);
  assertEquals(jobs.status(b.inputHash)?.state, "queued");
  release();
  await collect(jobs.events(a.inputHash, 0));
  await new Promise((resolve) => setTimeout(resolve, 10));
  assertEquals(runs.map((r) => r.buildId), ["mb_a", "mb_b"]);
  release();
  await collect(jobs.events(b.inputHash, 0));
});

Deno.test("a stream sends keep-alives while nothing happens", async () => {
  const { runner, release } = gatedRunner();
  const jobs = manager(runner);
  const request = await testRequest();
  jobs.submit(request);
  const seen: (BuildEvent | null)[] = [];
  for await (
    const item of jobs.events(request.inputHash, 0, {
      keepAlive: Temporal.Duration.from({ milliseconds: 20 }),
    })
  ) {
    seen.push(item);
    if (seen.filter((i) => i === null).length === 2) break;
  }
  assert(seen.some((i) => i === null));
  release();
});

Deno.test("a draining manager refuses new jobs and waits for running ones", async () => {
  const { runner, release } = gatedRunner();
  const jobs = manager(runner);
  const request = await testRequest();
  jobs.submit(request);
  await new Promise((resolve) => setTimeout(resolve, 5));
  const drained = jobs.drain();
  await assertRejects(
    async () =>
      jobs.submit(
        await testRequest({ ...TEST_INPUTS, basemapBuild: "20261224" }),
      ),
    DrainingError,
  );
  release();
  await drained;
  assertEquals(jobs.running, 0);
});
