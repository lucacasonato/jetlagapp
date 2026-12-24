// The CI side of the deploy gate and the outage probe (05 §10.4). No
// dependencies: it runs in a bare CI job and against any environment.
//
// `waitForQuietWindow` asks `GET /admin/deploy-readiness` until no game has a
// critical window, or the wait runs out (then the deploy goes ahead with a
// notice). `probeOutage` watches `/readyz` through a deploy and reports how
// long it was down.

export interface Env {
  /** Base URL of the api, such as `https://api-staging.example.com`. */
  url: string;
  fetch?: typeof fetch;
  /** Milliseconds of real time. Tests replace it. */
  sleep?: (ms: number) => Promise<void>;
  /** Monotonic milliseconds. Tests replace it. */
  now?: () => number;
  log?: (line: string) => void;
}

const realSleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

function env(e: Env) {
  return {
    url: e.url.replace(/\/+$/, ""),
    fetch: e.fetch ?? fetch,
    sleep: e.sleep ?? realSleep,
    now: e.now ?? (() => performance.now()),
    log: e.log ?? ((line: string) => console.log(line)),
  };
}

export interface CriticalWindow {
  gameId: string;
  kind: string;
  at: string;
}

export interface Readiness {
  quiet: boolean;
  games: number;
  critical: CriticalWindow[];
  draining: boolean;
  lastOutage?: { outage: string; boot: string; from: string; readyAt: string };
}

export class GateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GateError";
  }
}

async function readiness(
  e: ReturnType<typeof env>,
  token: string,
): Promise<Readiness | "unreachable"> {
  let response: Response;
  try {
    response = await e.fetch(`${e.url}/admin/deploy-readiness`, {
      headers: { authorization: `Bearer ${token}` },
    });
  } catch {
    return "unreachable";
  }
  if (response.status === 401 || response.status === 404) {
    await response.body?.cancel();
    throw new GateError(
      `deploy-readiness answered ${response.status}: check the deploy token and that DEPLOY_TOKEN is set on the api`,
    );
  }
  if (!response.ok) {
    await response.body?.cancel();
    return "unreachable";
  }
  return await response.json() as Readiness;
}

export interface GateOptions extends Env {
  token: string;
  /** How long to wait for a quiet window. Default 30 min (05 §10.4). */
  timeoutMs?: number;
  /** Time between checks. Default 30 s. */
  intervalMs?: number;
  /** How far ahead the deploy is announced. Default 2 min. */
  leadMs?: number;
  /** Expected downtime to announce. Default `PT45S`. */
  expectedDowntime?: string;
  /** Emergency fixes skip the gate (05 §10.4). */
  skip?: boolean;
}

export interface GateResult {
  outcome: "quiet" | "timeout" | "unreachable" | "skipped";
  waitedMs: number;
  checks: number;
  /** The windows seen at the last check. */
  critical: CriticalWindow[];
}

/**
 * Waits for a quiet window, then announces the deploy. Does not fail on a
 * timeout: the plan deploys anyway, with a notice. Throws `GateError` for a
 * wrong token or a server without the gate, which would otherwise pass
 * silently.
 */
export async function waitForQuietWindow(
  options: GateOptions,
): Promise<GateResult> {
  const e = env(options);
  const timeoutMs = options.timeoutMs ?? 30 * 60_000;
  const intervalMs = options.intervalMs ?? 30_000;
  const started = e.now();
  let checks = 0;
  let critical: CriticalWindow[] = [];
  if (options.skip) {
    e.log("::notice::deploy gate skipped");
    return { outcome: "skipped", waitedMs: 0, checks, critical };
  }
  for (;;) {
    const report = await readiness(e, options.token);
    checks++;
    const waitedMs = e.now() - started;
    if (report === "unreachable") {
      // A server that is down has nothing to protect, and the deploy may be
      // what brings it back.
      e.log("::warning::api unreachable, deploying without a gate");
      return { outcome: "unreachable", waitedMs, checks, critical };
    }
    critical = report.critical;
    if (report.quiet) {
      e.log(`quiet window after ${Math.round(waitedMs / 1000)} s`);
      await announce(e, options);
      return { outcome: "quiet", waitedMs, checks, critical };
    }
    if (waitedMs + intervalMs > timeoutMs) {
      e.log(
        `::warning::no quiet window in ${
          Math.round(timeoutMs / 60_000)
        } min, deploying anyway. Critical windows: ${
          critical.map((c) => `${c.kind}@${c.at}`).join(", ")
        }`,
      );
      await announce(e, options);
      return { outcome: "timeout", waitedMs, checks, critical };
    }
    e.log(
      `${critical.length} critical window(s), next ${critical[0]?.kind} at ${
        critical[0]?.at
      }. Waiting.`,
    );
    await e.sleep(intervalMs);
  }
}

async function announce(
  e: ReturnType<typeof env>,
  options: GateOptions,
): Promise<void> {
  // `expectedAt` is wall-clock time, not a duration: the server shows it to
  // clients, which compare it with their synced server clock.
  const expectedAt = Temporal.Now.instant()
    .add({ milliseconds: options.leadMs ?? 120_000 })
    .toString({ fractionalSecondDigits: 3 });
  try {
    const response = await e.fetch(`${e.url}/admin/deploy-pending`, {
      method: "PUT",
      headers: {
        authorization: `Bearer ${options.token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        expectedAt,
        expectedDowntime: options.expectedDowntime ?? "PT45S",
      }),
    });
    await response.body?.cancel();
    if (!response.ok) e.log(`::warning::announce answered ${response.status}`);
  } catch {
    e.log("::warning::could not announce the deploy");
  }
}

// -- outage probe -----------------------------------------------------------------------

export interface ProbeOptions extends Env {
  /** Time between `/readyz` polls. Default 1 s. */
  intervalMs?: number;
  /** How long to wait for the outage to begin. Default 20 min (a build). */
  startTimeoutMs?: number;
  /** How long an outage may last before the probe gives up. Default 5 min. */
  endTimeoutMs?: number;
  /** §10.4 target and budget. */
  targetMs?: number;
  budgetMs?: number;
}

export interface ProbeResult {
  /** `none`: the outage never began. `open`: it never ended. */
  state: "measured" | "none" | "open";
  /** From the first failed poll to the first ok one, within one poll interval. */
  outageMs: number;
  withinTarget: boolean;
  withinBudget: boolean;
}

async function ready(e: ReturnType<typeof env>): Promise<boolean> {
  try {
    const response = await e.fetch(`${e.url}/readyz`);
    await response.body?.cancel();
    return response.status === 200;
  } catch {
    return false;
  }
}

/**
 * Polls `/readyz` until it fails and then recovers. Run it just before the
 * deploy is triggered (or the push that triggers it). The first failed poll
 * starts the clock and the first ok poll after it stops it.
 */
export async function probeOutage(options: ProbeOptions): Promise<ProbeResult> {
  const e = env(options);
  const interval = options.intervalMs ?? 1000;
  const target = options.targetMs ?? 30_000;
  const budget = options.budgetMs ?? 120_000;
  const waitStarted = e.now();
  const startTimeout = options.startTimeoutMs ?? 20 * 60_000;
  const endTimeout = options.endTimeoutMs ?? 5 * 60_000;
  const result = (
    state: ProbeResult["state"],
    outageMs: number,
  ): ProbeResult => ({
    state,
    outageMs,
    withinTarget: state === "measured" && outageMs <= target,
    withinBudget: state === "measured" && outageMs <= budget,
  });

  while (await ready(e)) {
    if (e.now() - waitStarted > startTimeout) return result("none", 0);
    await e.sleep(interval);
  }
  const down = e.now();
  e.log("api went down");
  await e.sleep(interval);
  while (!(await ready(e))) {
    if (e.now() - down > endTimeout) return result("open", e.now() - down);
    await e.sleep(interval);
  }
  const outageMs = e.now() - down;
  e.log(`api back after ${(outageMs / 1000).toFixed(1)} s`);
  return result("measured", outageMs);
}

/** The server's own measurement of its last outage, after the probe. */
export async function serverMeasuredOutage(
  options: Env & { token: string },
): Promise<Readiness["lastOutage"] | undefined> {
  const e = env(options);
  const report = await readiness(e, options.token);
  return report === "unreachable" ? undefined : report.lastOutage;
}
