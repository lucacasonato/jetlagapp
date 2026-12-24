import { assert, assertEquals, assertRejects } from "@std/assert";
import {
  GateError,
  probeOutage,
  type Readiness,
  waitForQuietWindow,
} from "./gate.ts";

/** A clock the fake `sleep` moves, so waits take no real time. */
function clock() {
  let t = 0;
  return {
    now: () => t,
    sleep: (ms: number) => {
      t += ms;
      return Promise.resolve();
    },
  };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

const busy: Readiness = {
  quiet: false,
  games: 1,
  draining: false,
  critical: [{ gameId: "g", kind: "question_deadline", at: "t" }],
};
const quiet: Readiness = {
  quiet: true,
  games: 1,
  draining: false,
  critical: [],
};

Deno.test("the gate waits for a quiet window, then announces the deploy", async () => {
  const c = clock();
  const answers = [busy, busy, quiet];
  const calls: string[] = [];
  const result = await waitForQuietWindow({
    url: "https://api.test/",
    token: "t",
    intervalMs: 30_000,
    ...c,
    log: () => {},
    fetch: (input, init) => {
      const url = String(input);
      calls.push(`${init?.method ?? "GET"} ${url}`);
      assertEquals(
        (init?.headers as Record<string, string>).authorization,
        "Bearer t",
      );
      return Promise.resolve(
        url.endsWith("/deploy-readiness") ? json(answers.shift()) : json({}),
      );
    },
  });
  assertEquals(result.outcome, "quiet");
  assertEquals([result.checks, result.waitedMs], [3, 60_000]);
  assertEquals(calls, [
    "GET https://api.test/admin/deploy-readiness",
    "GET https://api.test/admin/deploy-readiness",
    "GET https://api.test/admin/deploy-readiness",
    "PUT https://api.test/admin/deploy-pending",
  ]);
});

Deno.test("after the timeout the deploy goes ahead with a warning", async () => {
  const c = clock();
  const logs: string[] = [];
  const result = await waitForQuietWindow({
    url: "https://api.test",
    token: "t",
    timeoutMs: 120_000,
    intervalMs: 30_000,
    ...c,
    log: (l) => logs.push(l),
    fetch: (input) =>
      Promise.resolve(
        String(input).endsWith("/deploy-readiness") ? json(busy) : json({}),
      ),
  });
  assertEquals(result.outcome, "timeout");
  assertEquals(result.critical.length, 1);
  assert(result.waitedMs <= 120_000);
  assert(logs.some((l) => l.startsWith("::warning::no quiet window")));
});

Deno.test("an unreachable api does not hold the deploy, a wrong token does", async () => {
  const down = await waitForQuietWindow({
    url: "https://api.test",
    token: "t",
    ...clock(),
    log: () => {},
    fetch: () => Promise.reject(new TypeError("connection refused")),
  });
  assertEquals(down.outcome, "unreachable");

  await assertRejects(
    () =>
      waitForQuietWindow({
        url: "https://api.test",
        token: "bad",
        ...clock(),
        log: () => {},
        fetch: () => Promise.resolve(json({}, 401)),
      }),
    GateError,
  );
});

Deno.test("skip leaves the server alone", async () => {
  const result = await waitForQuietWindow({
    url: "https://api.test",
    token: "t",
    skip: true,
    log: () => {},
    fetch: () => Promise.reject(new Error("must not be called")),
  });
  assertEquals(result.outcome, "skipped");
});

/** `/readyz` answers per call from a script of statuses (0 is a refused connection). */
function readyz(script: number[], c: ReturnType<typeof clock>) {
  return (_input: string | URL | Request) => {
    const status = script.shift() ?? 200;
    c.sleep(0);
    return status === 0
      ? Promise.reject(new TypeError("refused"))
      : Promise.resolve(new Response("", { status }));
  };
}

Deno.test("the probe measures first failed poll to first ok poll", async () => {
  const c = clock();
  // ok, ok, down for 20 polls (1 s each), back.
  const script = [200, 200, ...Array(20).fill(503), 200];
  const result = await probeOutage({
    url: "https://api.test",
    ...c,
    log: () => {},
    fetch: readyz(script, c),
  });
  assertEquals(result.state, "measured");
  assertEquals(result.outageMs, 20_000);
  assertEquals([result.withinTarget, result.withinBudget], [true, true]);
});

Deno.test("the probe flags an outage past the target and past the budget", async () => {
  const slow = clock();
  const over = await probeOutage({
    url: "https://api.test",
    ...slow,
    log: () => {},
    fetch: readyz([200, ...Array(60).fill(0), 200], slow),
  });
  assertEquals([over.withinTarget, over.withinBudget], [false, true]);

  const worse = clock();
  const way = await probeOutage({
    url: "https://api.test",
    ...worse,
    log: () => {},
    fetch: readyz([200, ...Array(130).fill(503), 200], worse),
  });
  assertEquals([way.withinTarget, way.withinBudget], [false, false]);
});

Deno.test("the probe reports a deploy that never started or never ended", async () => {
  const idle = clock();
  const none = await probeOutage({
    url: "https://api.test",
    startTimeoutMs: 10_000,
    ...idle,
    log: () => {},
    fetch: readyz([], idle),
  });
  assertEquals(none.state, "none");

  const stuck = clock();
  const open = await probeOutage({
    url: "https://api.test",
    endTimeoutMs: 10_000,
    ...stuck,
    log: () => {},
    fetch: readyz([200, ...Array(100).fill(503)], stuck),
  });
  assertEquals(open.state, "open");
});
