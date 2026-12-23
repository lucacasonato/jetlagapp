import { assertEquals, assertThrows } from "@std/assert";
import { FakeClock } from "@jetlag/time";
import { openStorage } from "../db/open.ts";
import { JobRunner } from "./runner.ts";

const START = Temporal.Instant.from("2026-12-23T10:00:00Z");

function setup() {
  const storage = openStorage(":memory:");
  const clock = new FakeClock(START);
  const runner = new JobRunner({ db: storage.main, clock });
  const rows = () =>
    storage.main.prepare(
      "SELECT kind, attempts, last_error, run_at FROM jobs ORDER BY kind",
    ).all() as {
      kind: string;
      attempts: number;
      last_error: string | null;
      run_at: string;
    }[];
  return { storage, clock, runner, rows };
}

Deno.test("jobs: a due job runs once and is deleted", async () => {
  const { runner, rows } = setup();
  const seen: unknown[] = [];
  runner.handle("a", (job) => {
    seen.push([job.payload, job.attempt]);
    return Promise.resolve();
  });
  runner.enqueue("a", { n: 1 });
  assertEquals(await runner.runDue(), 1);
  assertEquals(seen, [[{ n: 1 }, 1]]);
  assertEquals(rows(), []);
  assertEquals(await runner.runDue(), 0);
});

Deno.test("jobs: a job in the future waits, and kinds without a handler stay", async () => {
  const { runner, clock, rows } = setup();
  let ran = 0;
  runner.handle("a", () => {
    ran++;
    return Promise.resolve();
  });
  runner.enqueue("a", {}, START.add(Temporal.Duration.from({ hours: 1 })));
  runner.enqueue("media.process", { mediaId: "med_1" });
  assertEquals(await runner.runDue(), 0);
  clock.advance(Temporal.Duration.from({ hours: 1 }));
  assertEquals(await runner.runDue(), 1);
  assertEquals(ran, 1);
  assertEquals(rows().map((r) => r.kind), ["media.process"]);
});

Deno.test("jobs: a failing job comes back later with a longer backoff", async () => {
  const { runner, clock, rows } = setup();
  let calls = 0;
  runner.handle("a", () => {
    calls++;
    return Promise.reject(
      Object.assign(new Error("secret@example.test"), { code: "boom" }),
    );
  });
  runner.enqueue("a", {});
  await runner.runDue();
  assertEquals(calls, 1);
  // The error text can quote personal data. Only name and code are kept.
  assertEquals(rows()[0]!.last_error, "Error: boom");
  assertEquals(rows()[0]!.run_at, "2026-12-23T10:00:30.000Z");

  clock.advance(Temporal.Duration.from({ seconds: 29 }));
  await runner.runDue();
  assertEquals(calls, 1);
  clock.advance(Temporal.Duration.from({ seconds: 1 }));
  await runner.runDue();
  assertEquals(calls, 2);
  assertEquals(rows()[0]!.run_at, "2026-12-23T10:01:30.000Z");

  // The wait is capped at an hour.
  for (let i = 0; i < 12; i++) {
    clock.advance(Temporal.Duration.from({ hours: 2 }));
    await runner.runDue();
  }
  clock.advance(Temporal.Duration.from({ hours: 2 }));
  await runner.runDue();
  const last = rows()[0]!;
  const waited = Temporal.Instant.from(last.run_at).since(clock.now());
  assertEquals(waited.total({ unit: "minutes" }), 60);
});

Deno.test("jobs: a claimed job is not given to a second runner during its lease", async () => {
  const { storage, clock } = setup();
  const first = new JobRunner({ db: storage.main, clock });
  const second = new JobRunner({ db: storage.main, clock });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => release = resolve);
  let ran = 0;
  first.handle("a", async () => {
    ran++;
    await gate;
  });
  second.handle("a", () => {
    ran++;
    return Promise.resolve();
  });
  first.enqueue("a", {});
  const running = first.runDue();
  assertEquals(await second.runDue(), 0);
  release();
  await running;
  assertEquals(ran, 1);
});

Deno.test("jobs: one handler per kind", () => {
  const { runner } = setup();
  runner.handle("a", () => Promise.resolve());
  assertThrows(() => runner.handle("a", () => Promise.resolve()));
});
