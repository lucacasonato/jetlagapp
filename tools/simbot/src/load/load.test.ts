// Tests of the load tool: its counting, its checks, and a small run against
// the real server in this process (a few seconds).
import { assert, assertEquals } from "@std/assert";
import { Histogram } from "./histogram.ts";
import { parseCpuTime } from "./probe.ts";
import { buildReport, type RunInfo, textReport } from "./report.ts";
import { runLoad } from "./run.ts";
import { HIDER_LAT, mayHold, SEEKER_LAT } from "./shard.ts";
import { inProcStack } from "./stacks.ts";

Deno.test("histogram: quantiles within 4%, and parts add up", () => {
  const a = new Histogram();
  const b = new Histogram();
  for (let i = 1; i <= 1000; i++) (i % 2 === 0 ? a : b).add(i);
  a.merge(b);
  assertEquals(a.count, 1000);
  const p99 = a.quantile(0.99);
  assert(p99 >= 990 && p99 <= 1000 * 1.04, `p99 ${p99}`);
  const p50 = a.quantile(0.5);
  assert(p50 >= 500 && p50 <= 500 * 1.05, `p50 ${p50}`);
  const wire = Histogram.fromJSON(JSON.parse(JSON.stringify(a)));
  assertEquals(wire.quantile(0.95), a.quantile(0.95));
  assertEquals(new Histogram().quantile(0.99), 0);
});

Deno.test("ps cpu time formats of macOS and Linux", () => {
  assertEquals(parseCpuTime("1:23.45"), 83.45);
  assertEquals(parseCpuTime("00:01:23"), 83);
  assertEquals(parseCpuTime("2-01:00:00"), 2 * 86_400 + 3_600);
});

Deno.test("privacy check: seekers may not hold hider positions", () => {
  assert(mayHold("hider", "hider", HIDER_LAT));
  assert(mayHold("hider", "seeker", SEEKER_LAT));
  assert(mayHold("seeker", "seeker", SEEKER_LAT));
  // The sender is a hider.
  assert(!mayHold("seeker", "hider", HIDER_LAT));
  // The sender looks like a seeker, but the position is in the hider band.
  assert(!mayHold("seeker", "seeker", HIDER_LAT));
});

Deno.test("a small run against the real server passes every check", async () => {
  const stack = await inProcStack({ games: 2, players: 4, run: "smoke" });
  try {
    const report = await runLoad({
      stack,
      stackName: "inproc",
      games: 2,
      players: 4,
      durationSeconds: 11,
      cadenceSeconds: 5,
      batchFixes: 1,
      uplink: "mixed",
      workers: 0,
      setupConcurrency: 4,
      seed: 1,
      log: () => {},
    });
    const failed = report.checks.filter((c) => c.status === "fail");
    assertEquals(failed, []);
    assertEquals(report.size.games, 2);
    assertEquals(report.size.sockets, 8);
    assertEquals(report.verdict, "partial");
    // Something arrived, and nothing arrived where it must not.
    assert(report.privacy.checked > 0);
    assertEquals(report.privacy.hiderOnSeeker, 0);
    assertEquals(report.downlink.deliveryRatio, 1);
    assert(textReport(report).length > 10);
  } finally {
    await stack.stop();
  }
});

Deno.test("a report fails when a hider position reaches a seeker", () => {
  const info: RunInfo = {
    stack: "inproc",
    apiHost: "x",
    games: 1,
    players: 4,
    durationSeconds: 10,
    cadenceSeconds: 5,
    batchFixes: 1,
    uplink: "ws",
    workers: 1,
    seed: 1,
    startedAt: "2026-12-25T10:00:00Z",
  };
  const h = () => new Histogram().toJSON();
  const result = {
    shard: 0,
    gamesRequested: 1,
    gamesStarted: 1,
    setupFailures: 0,
    socketsExpected: 4,
    socketsSubscribed: 4,
    setupSeconds: 1,
    steadySeconds: 10,
    failures: {},
    uplink: {
      sentWs: 8,
      sentHttp: 0,
      okWs: 8,
      okHttp: 0,
      accepted: 8,
      dropped: 0,
      errors: {},
      ackWs: h(),
      ackHttp: h(),
    },
    downlink: {
      expected: 20,
      delivered: 20,
      frames: 20,
      items: 20,
      latency: h(),
      excess: h(),
      gap: h(),
    },
    privacy: { hiderOnSeeker: 1, foreign: 0, checked: 20, samples: [] },
    sockets: {
      sockets: 4,
      opened: 4,
      lost: 0,
      resumed: 0,
      connectFailures: 0,
      downMs: 0,
      longestDownMs: 0,
      errorFrames: 0,
      drains: 0,
      frames: 20,
      locFrames: 20,
      locItems: 20,
      closes: {},
    },
    generatorLag: h(),
  };
  const watched = {
    seconds: 10,
    server: {
      sampled: false,
      cpuCoresAvg: 0,
      cpuCoresPeak: 0,
      rssMbStart: 0,
      rssMbPeak: 0,
      rssMbEnd: 0,
    },
    health: { probes: 10, failures: 0, rtt: h() },
    machine: { cpus: 4, loadStart: 0, loadEnd: 0 },
  };
  const report = buildReport(info, [result], watched, null);
  assertEquals(report.verdict, "fail");
  assertEquals(report.checks.find((c) => c.id === "privacy")?.status, "fail");
});
