import { assert, assertEquals } from "@std/assert";
import { FakeClock } from "@jetlag/time";
import {
  type BuildInputs,
  type BuildSummary,
  TransitInputs,
} from "@jetlag/maps-protocol";
import { createHandler } from "../../../pipelines/maps/runner/src/http.ts";
import {
  type BuildRunner,
  JobManager,
} from "../../../pipelines/maps/runner/src/jobs.ts";
import { silentLogger } from "../../../pipelines/maps/runner/src/log.ts";
import {
  BuildFailure,
  StepFailure,
} from "../../../pipelines/maps/runner/src/errors.ts";
import { Logger } from "../log.ts";
import { createApp } from "../server.ts";
import { MapBuilds } from "./builds.ts";
import { PipelineClient } from "./pipeline-client.ts";

const TOKEN = "test-token-0123456789";

const INPUTS: BuildInputs = {
  region: "europe/monaco",
  extractDate: "2026-12-22",
  border: { bbox: [7.4, 43.7, 7.5, 43.8] },
  primaryTimeZone: "Europe/Monaco",
  basemapBuild: "20261222",
  basemapMaxZoom: 15,
  transit: TransitInputs.parse({}),
};

const SUMMARY: BuildSummary = {
  mapVersionId: `mv_${"a".repeat(64)}` as BuildSummary["mapVersionId"],
  manifestPath: `maps/pm/mv_${"a".repeat(64)}/${"b".repeat(64)}.manifest.json`,
  manifestSha256: "b".repeat(64),
  cached: false,
  stationCount: 0,
  gameDataBytes: 1,
  basemapBytes: 2,
};

/** The real pipeline service (job manager and HTTP handler) with a fake build, on a local port. */
function pipeline(run: BuildRunner) {
  const jobs = new JobManager({
    run,
    now: () => Temporal.Instant.from("2026-12-23T12:00:00Z"),
    logger: silentLogger,
    concurrency: 1,
  });
  const server = Deno.serve(
    { hostname: "127.0.0.1", port: 0, onListen: () => {} },
    createHandler({
      jobs,
      token: TOKEN,
      keepAlive: Temporal.Duration.from({ milliseconds: 50 }),
    }),
  );
  return {
    url: `http://127.0.0.1:${server.addr.port}`,
    jobs,
    close: () => server.shutdown(),
  };
}

const steps: BuildRunner = (_request, emit) => {
  emit({ type: "step.started", step: "snapshot", index: 1, count: 7 });
  emit({
    type: "step.finished",
    step: "snapshot",
    cached: false,
    duration: "PT1S",
  });
  return Promise.resolve(SUMMARY);
};

function logger() {
  const lines: Record<string, unknown>[] = [];
  return {
    lines,
    logger: new Logger({
      clock: new FakeClock(Temporal.Instant.from("2026-12-23T12:00:00Z")),
      sink: (line) => lines.push(JSON.parse(line)),
    }),
  };
}

Deno.test("a build runs through the api's client and the pipeline's HTTP service", async () => {
  const service = pipeline(steps);
  try {
    const { logger: log, lines } = logger();
    const builds = new MapBuilds({
      client: new PipelineClient({ url: service.url, token: TOKEN }),
      logger: log,
      newId: () => "mb_1",
    });
    const record = await builds.start(INPUTS);
    assertEquals(record.buildId, "mb_1");
    await builds.settled(record.buildId);

    assertEquals(record.state, "succeeded");
    assertEquals(record.result, SUMMARY);
    assertEquals(record.events.map((e) => e.type), [
      "job.queued",
      "step.started",
      "step.finished",
      "job.succeeded",
    ]);
    assert(record.events.every((e) => e.buildId === "mb_1"));
    // Progress is logged by code, never with coordinates.
    const logged = lines.filter((l) => l.event === "map.build.event");
    assertEquals(logged.length, 4);
    assertEquals(JSON.stringify(lines).includes("43.7"), false);

    // The same inputs return the same build and don't call the pipeline again.
    const again = await builds.start(INPUTS);
    assertEquals(again, record);
  } finally {
    await service.close();
  }
});

Deno.test("a build that takes longer than the keep-alive interval is followed to its end", async () => {
  const pause = () => new Promise((resolve) => setTimeout(resolve, 200));
  const service = pipeline(async (_request, emit) => {
    emit({ type: "step.started", step: "extract", index: 2, count: 7 });
    await pause();
    emit({
      type: "step.finished",
      step: "extract",
      cached: false,
      duration: "PT0.2S",
    });
    return SUMMARY;
  });
  try {
    const builds = new MapBuilds({
      client: new PipelineClient({ url: service.url, token: TOKEN }),
      logger: logger().logger,
      newId: () => "mb_1",
    });
    const record = await builds.start(INPUTS);
    await builds.settled(record.buildId);
    assertEquals(record.state, "succeeded");
    assertEquals(record.events.length, 4);
  } finally {
    await service.close();
  }
});

Deno.test("a failed build ends as failed and can be started again", async () => {
  let attempts = 0;
  const service = pipeline((request, emit) => {
    attempts++;
    if (attempts === 1) return Promise.reject(new Error("boom"));
    return steps(request, emit);
  });
  try {
    const builds = new MapBuilds({
      client: new PipelineClient({ url: service.url, token: TOKEN }),
      logger: logger().logger,
      newId: () => "mb_1",
    });
    const first = await builds.start(INPUTS);
    await builds.settled(first.buildId);
    assertEquals(first.state, "failed");
    const failed = first.events.at(-1)!;
    assert(failed.type === "job.failed" && failed.code === "internal");

    const retry = await builds.start(INPUTS);
    await builds.settled(retry.buildId);
    assertEquals(retry.state, "succeeded");
    assertEquals(attempts, 2);
  } finally {
    await service.close();
  }
});

Deno.test("a permanent failure ends the build: no requeue, not even on resume or retry", async () => {
  let attempts = 0;
  const service = pipeline(() => {
    attempts++;
    return Promise.reject(
      new StepFailure(
        "extract",
        new BuildFailure("map.too_large", { what: "extract" }),
      ),
    );
  });
  try {
    const client = new PipelineClient({ url: service.url, token: TOKEN });
    const builds = new MapBuilds({
      client,
      logger: logger().logger,
      newId: () => "mb_1",
    });
    const first = await builds.start(INPUTS);
    await builds.settled(first.buildId);
    assertEquals(first.state, "failed");
    const failed = first.events.at(-1)!;
    assert(failed.type === "job.failed" && failed.code === "map.too_large");

    // Started again (Try again, or the same inputs): the same failed build.
    const again = await builds.start(INPUTS);
    assertEquals(again, first);
    // An api that restarted follows the job again, and does not rerun it.
    const restarted = new MapBuilds({
      client,
      logger: logger().logger,
      newId: () => "mb_2",
    });
    const resumed = await restarted.resume(INPUTS);
    await restarted.settled(resumed.buildId);
    assertEquals(resumed.state, "failed");
    // Even a submission straight to the pipeline does not run it again.
    const direct = await restarted.start(INPUTS);
    await restarted.settled(direct.buildId);
    assertEquals(direct.state, "failed");
    await new Promise((resolve) => setTimeout(resolve, 50));
    assertEquals(attempts, 1);
    assertEquals(service.jobs.status(first.inputHash)?.attempt, 1);
  } finally {
    await service.close();
  }
});

Deno.test("a restarted api shows a running build's snapshot at once, not a replay from step 1", async () => {
  const release = Promise.withResolvers<void>();
  const service = pipeline(async (_request, emit) => {
    for (
      const [index, step] of ["snapshot", "extract", "clip", "layers"].entries()
    ) {
      emit({ type: "step.started", step, index: index + 1, count: 8 } as never);
    }
    await release.promise;
    return SUMMARY;
  });
  try {
    const client = new PipelineClient({ url: service.url, token: TOKEN });
    const first = new MapBuilds({
      client,
      logger: logger().logger,
      newId: () => "mb_1",
    });
    await first.start(INPUTS);
    // The job is at step 4 (layers): queued plus four steps.
    while (
      (service.jobs.status((await first.start(INPUTS)).inputHash)?.lastSeq ??
        0) < 5
    ) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    // The api restarts: a new MapBuilds follows the job again. What it
    // returns already has every event up to the pipeline's snapshot.
    const restarted = new MapBuilds({
      client,
      logger: logger().logger,
      newId: () => "mb_2",
    });
    const resumed = await restarted.resume(INPUTS);
    assertEquals(resumed.state, "running");
    assertEquals(resumed.events.length, 5);
    assertEquals(
      resumed.events.findLast((e) => e.type === "step.started")?.step,
      "layers",
    );
    // Nothing was submitted again: still the first attempt.
    assertEquals(service.jobs.status(resumed.inputHash)?.attempt, 1);
    release.resolve();
    await restarted.settled(resumed.buildId);
    assertEquals(resumed.state, "succeeded");
    await first.settled(resumed.buildId);
  } finally {
    release.resolve();
    await service.close();
  }
});

Deno.test("the client re-attaches after the stream drops and continues from the last seq", async () => {
  const service = pipeline(steps);
  try {
    const client = new PipelineClient({ url: service.url, token: TOKEN });
    let dropped = false;
    // The first events stream ends after two events, as if the connection broke.
    const flaky = {
      submit: client.submit.bind(client),
      async *events(hash: string, after: number) {
        let n = 0;
        for await (const event of client.events(hash, after)) {
          yield event;
          if (!dropped && ++n === 2) {
            dropped = true;
            return;
          }
        }
      },
    };
    const builds = new MapBuilds({
      client: flaky,
      logger: logger().logger,
      newId: () => "mb_1",
      retryDelay: Temporal.Duration.from({ milliseconds: 1 }),
    });
    const record = await builds.start(INPUTS);
    await builds.settled(record.buildId);
    assertEquals(record.state, "succeeded");
    assertEquals(record.events.map((e) => e.seq), [1, 2, 3, 4]);
  } finally {
    await service.close();
  }
});

Deno.test("a pipeline that never answers marks the build lost", async () => {
  const builds = new MapBuilds({
    client: {
      submit: (request) =>
        Promise.resolve({
          created: true,
          status: {
            inputHash: request.inputHash,
            buildId: request.buildId,
            state: "queued",
            attempt: 1,
            lastSeq: 0,
          },
        }),
      // deno-lint-ignore require-yield
      async *events() {
        throw new Error("connection refused");
      },
    },
    logger: logger().logger,
    newId: () => "mb_1",
    retryDelay: Temporal.Duration.from({ milliseconds: 1 }),
    maxReattach: 2,
  });
  const record = await builds.start(INPUTS);
  await builds.settled(record.buildId);
  assertEquals(record.state, "lost");
});

Deno.test("the stub routes start a build and report its events", async () => {
  const service = pipeline(steps);
  try {
    const { logger: log } = logger();
    const builds = new MapBuilds({
      client: new PipelineClient({ url: service.url, token: TOKEN }),
      logger: log,
      newId: () => "mb_1",
    });
    const app = createApp({ logger: log, mapBuilds: builds });
    const call = (path: string, init?: RequestInit) =>
      app.handler(new Request(`http://localhost${path}`, init));

    const bad = await call("/internal/map-builds", {
      method: "POST",
      body: JSON.stringify({ inputs: { region: "x" } }),
    });
    assertEquals(bad.status, 400);

    const started = await call("/internal/map-builds", {
      method: "POST",
      body: JSON.stringify({ inputs: INPUTS }),
    });
    assertEquals(started.status, 202);
    const { buildId } = await started.json();
    assertEquals(buildId, "mb_1");
    await builds.settled(buildId);

    const status = await (await call(`/internal/map-builds/${buildId}`)).json();
    assertEquals(status.state, "succeeded");
    assertEquals(status.result, SUMMARY);
    assertEquals(status.events.length, 4);
    const tail = await (await call(`/internal/map-builds/${buildId}?after=3`))
      .json();
    assertEquals(tail.events.map((e: { seq: number }) => e.seq), [4]);
    assertEquals((await call("/internal/map-builds/nope")).status, 404);
  } finally {
    await service.close();
  }
});

Deno.test("without a build service the stub routes don't exist", async () => {
  const app = createApp({ logger: logger().logger });
  const response = await app.handler(
    new Request("http://localhost/internal/map-builds", { method: "POST" }),
  );
  assertEquals(response.status, 404);
});

Deno.test("the previous version reaches the pipeline with the request", async () => {
  const seen: (string | undefined)[] = [];
  const service = pipeline((request) => {
    seen.push(request.previousVersion);
    return Promise.resolve(SUMMARY);
  });
  try {
    const previous = SUMMARY.mapVersionId;
    const builds = new MapBuilds({
      client: new PipelineClient({ url: service.url, token: TOKEN }),
      logger: logger().logger,
      newId: () => "mb_1",
    });
    const record = await builds.start(INPUTS, previous);
    await builds.settled(record.buildId);
    assertEquals(seen, [previous]);
  } finally {
    await service.close();
  }
});
