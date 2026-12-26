// Turns what the shards measured into a report with a verdict against the
// targets of 05 §2.4 and §11.5.
import { Histogram, type Summary } from "./histogram.ts";
import type { WatchResult } from "./probe.ts";
import type { ShardResult } from "./shard.ts";

/** The targets. 05 §11.5: 2,000 concurrent games (12k sockets) on staging. */
export const TARGETS = {
  games: 2_000,
  playersPerGame: 6,
  sockets: 12_000,
  /** 05 §2.4: a fix every 5 s while moving. */
  cadenceSeconds: 5,
  /** Fan-out p99 beyond the 1 s coalescing window, in ms (05 §11.5). */
  fanoutP99Ms: 500,
  /** Event loop lag p99 on the server, in ms (05 §2.4). Read from OTel. */
  eventLoopLagP99Ms: 20,
} as const;

/** A run is only a verdict on the targets at this size or above. */
export const FULL_SIZE = { games: TARGETS.games, sockets: TARGETS.sockets };

export interface RunInfo {
  /** `spawn`, `inproc` or `remote`. */
  stack: string;
  apiHost: string;
  games: number;
  players: number;
  durationSeconds: number;
  cadenceSeconds: number;
  batchFixes: number;
  uplink: string;
  workers: number;
  seed: number;
  startedAt: string;
}

export type Status = "pass" | "fail" | "info" | "not measured";

export interface Check {
  id: string;
  what: string;
  target: string;
  actual: string;
  status: Status;
}

export interface Report {
  run: RunInfo;
  /**
   * `pass`: full size and every check passed. `partial`: every check passed
   * at a smaller size than the targets. `fail`: a check failed.
   * `inconclusive`: a check failed while the generator or the machine was
   * saturated (the times may be theirs). Privacy and server errors still fail.
   */
  verdict: "pass" | "partial" | "fail" | "inconclusive";
  size: {
    games: number;
    sockets: number;
    fullSize: boolean;
    targetGames: number;
    targetSockets: number;
  };
  setup: {
    seconds: number;
    failures: number;
    failureKinds: Record<string, number>;
  };
  steadySeconds: number;
  uplink: {
    fixesPerSecond: number;
    targetFixesPerSecond: number;
    sent: number;
    ok: number;
    errorRate: number;
    errors: Record<string, number>;
    ackWs: Summary;
    ackHttp: Summary;
  };
  downlink: {
    framesPerSecond: number;
    itemsPerSecond: number;
    deliveryRatio: number;
    /** Send to receipt. Includes the coalescing window by design. */
    latency: Summary;
    /** The part beyond the 1 s window: what the target is about. */
    excess: Summary;
    gap: Summary;
  };
  sockets: ShardResult["sockets"] & { subscribed: number };
  privacy: ShardResult["privacy"];
  server: WatchResult["server"];
  health: { probes: number; failures: number; rtt: Summary };
  machine: WatchResult["machine"];
  generator: { lag: Summary; saturated: boolean; rssMb: number };
  serverLog: string[];
  checks: Check[];
}

const pct = (n: number): string => `${(n * 100).toFixed(2)}%`;

function sum<T>(items: readonly T[], pick: (item: T) => number): number {
  return items.reduce((total, item) => total + pick(item), 0);
}

function mergeHist(
  items: readonly ShardResult[],
  pick: (item: ShardResult) => ReturnType<Histogram["toJSON"]>,
): Histogram {
  const out = new Histogram();
  for (const item of items) out.merge(Histogram.fromJSON(pick(item)));
  return out;
}

function mergeRecords(
  items: readonly ShardResult[],
  pick: (item: ShardResult) => Record<string, number>,
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const item of items) {
    for (const [key, n] of Object.entries(pick(item))) {
      out[key] = (out[key] ?? 0) + n;
    }
  }
  return out;
}

export function buildReport(
  run: RunInfo,
  results: readonly ShardResult[],
  watched: WatchResult,
  serverLog: readonly string[] | null,
): Report {
  const games = sum(results, (r) => r.gamesStarted);
  const sockets = sum(results, (r) => r.socketsSubscribed);
  const steady = Math.max(...results.map((r) => r.steadySeconds));
  const sentWs = sum(results, (r) => r.uplink.sentWs);
  const sentHttp = sum(results, (r) => r.uplink.sentHttp);
  const okWs = sum(results, (r) => r.uplink.okWs);
  const okHttp = sum(results, (r) => r.uplink.okHttp);
  const errors = mergeRecords(results, (r) => r.uplink.errors);
  const sent = sentWs + sentHttp;
  const ok = okWs + okHttp;
  const accepted = sum(results, (r) => r.uplink.accepted);
  const expected = sum(results, (r) => r.downlink.expected);
  const delivered = sum(results, (r) => r.downlink.delivered);
  const latency = mergeHist(results, (r) => r.downlink.latency);
  const excess = mergeHist(results, (r) => r.downlink.excess);
  const gap = mergeHist(results, (r) => r.downlink.gap);
  const lag = mergeHist(results, (r) => r.generatorLag);
  const rtt = Histogram.fromJSON(watched.health.rtt);
  const privacy = {
    hiderOnSeeker: sum(results, (r) => r.privacy.hiderOnSeeker),
    foreign: sum(results, (r) => r.privacy.foreign),
    checked: sum(results, (r) => r.privacy.checked),
    samples: results.flatMap((r) => r.privacy.samples).slice(0, 5),
  };
  const sock = results.map((r) => r.sockets);
  const socketTotals: ShardResult["sockets"] & { subscribed: number } = {
    sockets: sum(sock, (s) => s.sockets),
    subscribed: sockets,
    opened: sum(sock, (s) => s.opened),
    lost: sum(sock, (s) => s.lost),
    resumed: sum(sock, (s) => s.resumed),
    connectFailures: sum(sock, (s) => s.connectFailures),
    downMs: sum(sock, (s) => s.downMs),
    longestDownMs: Math.max(0, ...sock.map((s) => s.longestDownMs)),
    errorFrames: sum(sock, (s) => s.errorFrames),
    drains: sum(sock, (s) => s.drains),
    frames: sum(sock, (s) => s.frames),
    locFrames: sum(sock, (s) => s.locFrames),
    locItems: sum(sock, (s) => s.locItems),
    closes: {},
  };
  for (const s of sock) {
    for (const [code, n] of Object.entries(s.closes)) {
      socketTotals.closes[Number(code)] =
        (socketTotals.closes[Number(code)] ?? 0) + n;
    }
  }
  const targetFixes = (games * run.players) / run.cadenceSeconds;
  const fixesPerSecond = steady > 0 ? accepted / steady : 0;
  const errorCount = Object.values(errors).reduce((a, b) => a + b, 0);
  const errorRate = sent === 0 ? 1 : errorCount / sent;
  const deliveryRatio = expected === 0 ? 0 : delivered / expected;
  const generatorLag = lag.summary();
  // The machine counts too: a server that waits for a CPU looks slow, and the
  // load average says whether the other processes on the machine left one.
  const machineBusy = watched.machine.loadStart > watched.machine.cpus * 1.5;
  const saturated = generatorLag.p99 > 50 || machineBusy;
  const setupFailures = sum(results, (r) => r.setupFailures);
  const requested = sum(results, (r) => r.gamesRequested);

  const checks: Check[] = [];
  const check = (
    id: string,
    what: string,
    target: string,
    actual: string,
    pass: boolean | null,
  ) =>
    checks.push({
      id,
      what,
      target,
      actual,
      status: pass === null ? "info" : pass ? "pass" : "fail",
    });
  check(
    "games",
    "games set up and started",
    `${requested} of ${requested}`,
    `${games} of ${requested}`,
    games === requested,
  );
  check(
    "sockets",
    "sockets subscribed before the steady phase",
    `${requested * run.players}`,
    `${sockets}`,
    sockets === requested * run.players,
  );
  check(
    "sockets.lost",
    "sockets that dropped during the steady phase",
    "0",
    `${socketTotals.lost} (resumed ${socketTotals.resumed}, longest gap ${
      Math.round(socketTotals.longestDownMs)
    } ms)`,
    socketTotals.lost === 0,
  );
  check(
    "uplink.errors",
    "uploads that failed",
    "< 0.1%",
    `${pct(errorRate)} (${errorCount} of ${sent})`,
    errorRate < 0.001,
  );
  check(
    "uplink.rate",
    "fixes the server kept per second (05 §2.4: 1.2 per game)",
    `>= ${(targetFixes * 0.95).toFixed(1)}`,
    fixesPerSecond.toFixed(1),
    fixesPerSecond >= targetFixes * 0.95,
  );
  check(
    "fanout.p99",
    "fan-out delay beyond the 1 s coalescing window, p99 (05 §11.5)",
    `< ${TARGETS.fanoutP99Ms} ms`,
    `${excess.summary().p99} ms`,
    excess.quantile(0.99) < TARGETS.fanoutP99Ms,
  );
  check(
    "fanout.delivery",
    "positions that reached every allowed viewer",
    ">= 99.5%",
    `${pct(deliveryRatio)} (${delivered} of ${expected})`,
    deliveryRatio >= 0.995,
  );
  const maxGap = run.cadenceSeconds * run.batchFixes * 1000 + 2_000;
  check(
    "fanout.gap",
    "time between two updates of one player on one socket, p99",
    `<= ${maxGap} ms`,
    `${gap.summary().p99} ms`,
    gap.quantile(0.99) <= maxGap,
  );
  check(
    "privacy",
    "hider positions on seeker sockets, and positions of other games",
    "0",
    `${privacy.hiderOnSeeker} and ${privacy.foreign} of ${privacy.checked} items`,
    privacy.hiderOnSeeker === 0 && privacy.foreign === 0 &&
      privacy.checked > 0 && delivered > 0,
  );
  if (serverLog === null) {
    checks.push({
      id: "server.errors",
      what: "warnings and errors the server logged",
      target: "0",
      actual: "not visible: read the Railway logs",
      status: "not measured",
    });
  } else {
    check(
      "server.errors",
      "warnings and errors the server logged",
      "0",
      `${serverLog.length}`,
      serverLog.length === 0,
    );
  }
  check(
    "health.rtt",
    "health probe round trip, p99 (stands in for event loop lag < 20 ms)",
    `< 100 ms`,
    `${rtt.summary().p99} ms (${watched.health.failures} failed)`,
    null,
  );
  checks.push({
    id: "server.cpu",
    what: "server CPU and memory",
    target: "memory within the Railway plan",
    actual: watched.server.sampled
      ? `${watched.server.cpuCoresAvg} cores avg, ${watched.server.cpuCoresPeak} peak; RSS ${watched.server.rssMbStart} -> ${watched.server.rssMbPeak} MB`
      : "not sampled (no pid): read Railway metrics",
    status: watched.server.sampled ? "info" : "not measured",
  });
  for (
    const [id, what] of [
      ["mailbox.lag", "actor mailbox lag"],
      ["eventloop.lag", "server event loop lag p99 < 20 ms"],
      ["sqlite.latency", "SQLite write latency"],
      ["deploy.gap", "deploy gap under load: zero lost intents, 100% resume"],
    ] as const
  ) {
    checks.push({
      id,
      what,
      target: "see docs/load-testing.md",
      actual: "server side: read from the traces and metrics",
      status: "not measured",
    });
  }

  const fullSize = games >= FULL_SIZE.games && sockets >= FULL_SIZE.sockets;
  const failed = checks.some((c) => c.status === "fail");
  // A privacy hit or a server error is never excused by a busy machine.
  const hard = checks.some((c) =>
    c.status === "fail" && (c.id === "privacy" || c.id === "server.errors")
  );
  const verdict: Report["verdict"] = failed
    ? (saturated && !hard ? "inconclusive" : "fail")
    : fullSize
    ? "pass"
    : "partial";

  return {
    run,
    verdict,
    size: {
      games,
      sockets,
      fullSize,
      targetGames: FULL_SIZE.games,
      targetSockets: FULL_SIZE.sockets,
    },
    setup: {
      seconds: Math.max(...results.map((r) => r.setupSeconds)),
      failures: setupFailures,
      failureKinds: mergeRecords(results, (r) => r.failures),
    },
    steadySeconds: steady,
    uplink: {
      fixesPerSecond: Math.round(fixesPerSecond * 10) / 10,
      targetFixesPerSecond: Math.round(targetFixes * 10) / 10,
      sent,
      ok,
      errorRate,
      errors,
      ackWs: mergeHist(results, (r) => r.uplink.ackWs).summary(),
      ackHttp: mergeHist(results, (r) => r.uplink.ackHttp).summary(),
    },
    downlink: {
      framesPerSecond: Math.round(
        (sum(results, (r) => r.downlink.frames) / Math.max(1, steady)) * 10,
      ) / 10,
      itemsPerSecond: Math.round(
        (sum(results, (r) => r.downlink.items) / Math.max(1, steady)) * 10,
      ) / 10,
      deliveryRatio,
      latency: latency.summary(),
      excess: excess.summary(),
      gap: gap.summary(),
    },
    sockets: socketTotals,
    privacy,
    server: watched.server,
    health: {
      probes: watched.health.probes,
      failures: watched.health.failures,
      rtt: rtt.summary(),
    },
    machine: watched.machine,
    generator: {
      lag: generatorLag,
      saturated,
      rssMb: Math.round(Deno.memoryUsage().rss / 1048576),
    },
    serverLog: (serverLog ?? []).slice(0, 10),
    checks,
  };
}

/** The short text of a report. */
export function textReport(report: Report): string[] {
  const r = report;
  const lines = [
    `load test: ${r.verdict.toUpperCase()}` +
    (r.size.fullSize
      ? " (at the size of the targets)"
      : ` (smaller than the targets: ${r.size.games} of ${r.size.targetGames} games, ${r.size.sockets} of ${r.size.targetSockets} sockets)`),
    `stack ${r.run.stack} ${r.run.apiHost}; ${r.size.games} games x ${r.run.players} players, ` +
    `${
      r.steadySeconds.toFixed(0)
    } s steady, uplink ${r.run.uplink}, ${r.run.workers} generator process(es)`,
    `setup ${r.setup.seconds.toFixed(1)} s, ${r.setup.failures} failed games`,
    `uplink ${r.uplink.fixesPerSecond}/s fixes (target ${r.uplink.targetFixesPerSecond}/s), ack ws p50/p99 ${r.uplink.ackWs.p50}/${r.uplink.ackWs.p99} ms, http ${r.uplink.ackHttp.p50}/${r.uplink.ackHttp.p99} ms`,
    `downlink ${r.downlink.framesPerSecond} frames/s, ${r.downlink.itemsPerSecond} items/s; ` +
    `send to receipt p50/p95/p99 ${r.downlink.latency.p50}/${r.downlink.latency.p95}/${r.downlink.latency.p99} ms; ` +
    `beyond the 1 s window p50/p95/p99 ${r.downlink.excess.p50}/${r.downlink.excess.p95}/${r.downlink.excess.p99} ms`,
    `server ${
      r.server.sampled
        ? `${r.server.cpuCoresAvg} cores avg / ${r.server.cpuCoresPeak} peak, RSS ${r.server.rssMbStart} -> ${r.server.rssMbPeak} MB`
        : "not sampled"
    }; machine ${r.machine.cpus} cpus, load ${r.machine.loadStart} -> ${r.machine.loadEnd}`,
    `generator event loop lag p50/p99 ${r.generator.lag.p50}/${r.generator.lag.p99} ms` +
    (r.generator.saturated
      ? " (SATURATED, generator or machine: times are upper bounds)"
      : ""),
    "",
  ];
  for (const c of r.checks) {
    lines.push(
      `${c.status.toUpperCase().padEnd(12)} ${
        c.id.padEnd(16)
      } ${c.what}: ${c.actual} (target ${c.target})`,
    );
  }
  for (const [kind, n] of Object.entries(r.uplink.errors)) {
    lines.push(`  upload error ${kind}: ${n}`);
  }
  for (const [kind, n] of Object.entries(r.setup.failureKinds).slice(0, 8)) {
    lines.push(`  setup failure ${kind}: ${n}`);
  }
  for (const line of r.privacy.samples) lines.push(`  privacy ${line}`);
  for (const line of r.serverLog.slice(0, 5)) lines.push(`  server ${line}`);
  return lines;
}
