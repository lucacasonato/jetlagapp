import { metrics } from "@opentelemetry/api";

/**
 * App metrics for the 05 §9.2 dashboard panels. Deno's built-in OTel
 * registers the meter provider when `OTEL_DENO=true`; without it these calls
 * are no-ops. Attribute values are route patterns and kinds only, never ids
 * or coordinates (05 §9.3).
 *
 * Units are seconds, as in the OTel semantic conventions. Histogram bucket
 * bounds are listed per instrument so panels have a usable resolution around
 * the §9.2 thresholds.
 */

const meter = metrics.getMeter("@jetlag/server");

const SECONDS_FAST = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10];
const SECONDS_TIMER = [0.01, 0.05, 0.1, 0.5, 1, 2, 5, 10, 30, 60];

/** `http_server_duration` by route (§9.2: p95 > 500 ms for 10 min). */
const httpDuration = meter.createHistogram("jetlag.http.server.duration", {
  description: "Request handling time by route.",
  unit: "s",
  advice: { explicitBucketBoundaries: SECONDS_FAST },
});

/** Timer lateness, `firedAt - scheduledAt` (§9.2: p99 > 2 s). */
const timerLateness = meter.createHistogram("jetlag.timer.lateness", {
  description: "How late a game timer fired, by timer kind.",
  unit: "s",
  advice: { explicitBucketBoundaries: SECONDS_TIMER },
});

/** Event-loop lag (§9.2: p99 > 50 ms for 5 min). */
const eventLoopLag = meter.createHistogram("jetlag.event_loop.lag", {
  description: "Extra delay of a 100 ms timer.",
  unit: "s",
  advice: { explicitBucketBoundaries: SECONDS_FAST },
});

/** Location fixes by outcome (§9.2: ingest rate). */
const locationFixes = meter.createCounter("jetlag.location.fixes", {
  description: "Location fixes received, by outcome.",
});

/** Capture to receipt (§9.2: upload lag p95 > 60 s). */
const locationLag = meter.createHistogram("jetlag.location.upload_lag", {
  description: "Seconds from capture to receipt of the newest fix of a batch.",
  unit: "s",
  advice: { explicitBucketBoundaries: [1, 5, 10, 30, 60, 120, 300, 600] },
});

/** Resident set size, to compare with the memory limit (§9.2: RSS > 80%). */
meter.createObservableGauge("jetlag.process.rss", {
  description: "Resident set size of the api process.",
  unit: "By",
}).addCallback((result) => result.observe(Deno.memoryUsage().rss));

/** Last heartbeat of the old process to ready of the new one (§10.4: target 30 s, budget 120 s). */
const deployOutage = meter.createHistogram("jetlag.deploy.outage", {
  description: "Measured outage of a deploy or restart.",
  unit: "s",
  advice: { explicitBucketBoundaries: [5, 10, 15, 30, 45, 60, 90, 120, 180] },
});

// TODO(SRV-*): actor mailbox lag, WS sockets and reconnects, location ingest
// lag, push sent/failed, email sends and the other §9.2 series, as the code
// that produces them lands.
// TODO(PLAT-07): Litestream replication lag.

export function recordHttpDuration(
  route: string,
  method: string,
  status: number,
  seconds: number,
): void {
  httpDuration.record(seconds, {
    "http.route": route,
    "http.request.method": method,
    "http.response.status_class": `${Math.trunc(status / 100)}xx`,
  });
}

/** Counts only. No game, user or position is attached (05 §9.3). */
export function recordLocationFixes(
  accepted: number,
  dropped: number,
  lagSeconds?: number,
): void {
  if (accepted > 0) locationFixes.add(accepted, { outcome: "accepted" });
  if (dropped > 0) locationFixes.add(dropped, { outcome: "dropped" });
  if (lagSeconds !== undefined) locationLag.record(Math.max(0, lagSeconds));
}

export function recordDeployOutage(seconds: number): void {
  deployOutage.record(seconds);
}

export function recordTimerLateness(kind: string, seconds: number): void {
  timerLateness.record(Math.max(0, seconds), { "timer.kind": kind });
}

const EVENT_LOOP_PERIOD = Temporal.Duration.from({ milliseconds: 100 });

/** Samples event-loop lag until the returned function is called. */
export function startEventLoopMonitor(): () => void {
  const period = EVENT_LOOP_PERIOD.total("milliseconds");
  let last = performance.now();
  const id = setInterval(() => {
    const now = performance.now();
    eventLoopLag.record(Math.max(0, now - last - period) / 1000);
    last = now;
  }, period);
  Deno.unrefTimer(id);
  return () => clearInterval(id);
}
