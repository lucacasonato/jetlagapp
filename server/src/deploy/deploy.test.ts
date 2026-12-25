// The deploy gate and the drain order (05 §10.4), without a real socket. The
// whole path with a running game is in drill.test.ts.
import { assert, assertEquals } from "@std/assert";
import { FakeClock, minutes, seconds } from "@jetlag/time";
import { Logger } from "../log.ts";
import { createApp } from "../server.ts";
import { CLOSE } from "@jetlag/api/realtime";
import { GAME, harness } from "../realtime/testing.ts";
import {
  CRITICAL_KINDS,
  type DeadlineSource,
  deployReadiness,
  DeployState,
  drainServer,
  recordBootOutage,
} from "./mod.ts";
import { DEFAULT_EXPECTED_DOWNTIME } from "./state.ts";

const T0 = Temporal.Instant.from("2026-12-23T10:00:00Z");
const TOKEN = "gate-token-0123456789";

const game = (
  gameId: string,
  ...deadlines: [string, Temporal.Duration][]
): DeadlineSource => ({
  gameId,
  deadlines: () =>
    deadlines.map(([kind, after]) => ({ kind, at: T0.add(after) })),
});

Deno.test("a game with nothing close is quiet", () => {
  const report = deployReadiness(
    [
      game("g1", ["question_deadline", minutes(10)]),
      game("g2", ["hard_out", minutes(1)], ["curse_expiry", minutes(1)]),
    ],
    T0,
  );
  assertEquals(report.quiet, true);
  assertEquals([report.critical, report.games], [[], 2]);
});

Deno.test("answer deadlines count from 2 min, the others from 3 min", () => {
  const report = deployReadiness(
    [
      game("g1", ["question_deadline", minutes(2)]),
      game("g2", ["question_deadline", seconds(121)]),
      game("g3", ["hiding_period_end", minutes(3)]),
      game("g4", ["hiding_period_end", seconds(181)]),
      game("g5", ["game_day_start_check", seconds(30)]),
      game("g6", ["curse_hangman_final_wait", minutes(1)]),
    ],
    T0,
  );
  assertEquals(report.quiet, false);
  assertEquals(
    report.critical.map((c) => [c.gameId, c.kind]),
    [
      ["g5", "game_day_start_check"],
      ["g6", "curse_hangman_final_wait"],
      ["g1", "question_deadline"],
      ["g3", "hiding_period_end"],
    ],
  );
});

Deno.test("an overdue deadline is not a window, the actor fires it at once", () => {
  const report = deployReadiness(
    [game("g1", ["question_deadline", seconds(-5)])],
    T0,
  );
  assertEquals(report.quiet, true);
});

Deno.test("every critical kind is one the rules emit", async () => {
  // Guards against a renamed deadline silently dropping out of the gate.
  const root = new URL("../../../packages/rules/src/", import.meta.url);
  let rules = "";
  for (
    const file of [
      "run/machine.ts",
      "questions/engine.ts",
      "game/machine.ts",
      "curses/machine.ts",
    ]
  ) rules += await Deno.readTextFile(new URL(file, root));
  for (const kind of Object.keys(CRITICAL_KINDS)) {
    assert(rules.includes(`"${kind}"`), `no rules file emits ${kind}`);
  }
});

Deno.test("the expected downtime follows the last measured outage", () => {
  const state = new DeployState();
  assertEquals(state.expectedDowntime(), DEFAULT_EXPECTED_DOWNTIME);
  const measure = (s: number) =>
    state.recordOutage({
      from: T0,
      readyAt: T0.add(seconds(s)),
      outage: seconds(s),
      boot: seconds(1),
    });
  measure(20);
  assertEquals(state.expectedDowntime().total("seconds"), 30);
  measure(2);
  assertEquals(state.expectedDowntime().total("seconds"), 15);
  measure(400);
  assertEquals(state.expectedDowntime().total("seconds"), 120);
  state.announce({ expectedAt: T0, expectedDowntime: seconds(50) });
  assertEquals(state.expectedDowntime().total("seconds"), 50);
});

Deno.test("the measured outage is logged, kept, and absent on a first boot", () => {
  const lines: Record<string, unknown>[] = [];
  const logger = new Logger({
    clock: new FakeClock(T0),
    sink: (line) => lines.push(JSON.parse(line)),
  });
  const state = new DeployState();
  const none = recordBootOutage({
    window: undefined,
    readyAt: T0,
    state,
    logger,
  });
  assertEquals([none, state.lastOutage, lines], [undefined, undefined, []]);

  const measured = recordBootOutage({
    window: { from: T0, to: T0.add(seconds(20)), length: seconds(20) },
    readyAt: T0.add(seconds(24)),
    state,
    logger,
  })!;
  assertEquals(measured.outage.total("seconds"), 24);
  assertEquals(measured.boot.total("seconds"), 4);
  assertEquals(state.lastOutage, measured);
  assertEquals(lines.length, 1);
  assertEquals(lines[0]!.event, "deploy.outage");
  assertEquals(lines[0]!.outage, "PT24S");
  assertEquals(lines[0]!.boot, "PT4S");
});

// -- the admin routes ---------------------------------------------------------------------

function gateApp(games: DeadlineSource[], token: string | undefined) {
  const state = new DeployState();
  const app = createApp({
    logger: new Logger({ clock: new FakeClock(T0), sink: () => {} }),
    api: { clock: new FakeClock(T0) },
    deploy: { state, games: () => games, token },
  });
  return { app, state };
}

const admin = (path: string, init: RequestInit = {}, token = TOKEN) =>
  new Request(`http://localhost${path}`, {
    ...init,
    headers: { authorization: `Bearer ${token}`, ...init.headers },
  });

Deno.test("deploy-readiness needs the token and reports the windows", async () => {
  const { app } = gateApp(
    [game("g1", ["question_deadline", minutes(1)])],
    TOKEN,
  );
  const anonymous = await app.handler(
    new Request("http://localhost/admin/deploy-readiness"),
  );
  assertEquals(anonymous.status, 401);
  await anonymous.body?.cancel();
  const wrong = await app.handler(
    admin("/admin/deploy-readiness", {}, "gate-token-wrong-wrong"),
  );
  assertEquals(wrong.status, 401);
  await wrong.body?.cancel();

  const ok = await app.handler(admin("/admin/deploy-readiness"));
  assertEquals(ok.status, 200);
  const body = await ok.json();
  assertEquals(body.quiet, false);
  assertEquals(body.critical, [{
    gameId: "g1",
    kind: "question_deadline",
    at: "2026-12-23T10:01:00.000Z",
  }]);
  assertEquals(body.draining, false);
});

Deno.test("without a token the admin routes do not exist", async () => {
  const { app } = gateApp([], undefined);
  const res = await app.handler(admin("/admin/deploy-readiness"));
  assertEquals(res.status, 404);
  await res.body?.cancel();
});

Deno.test("the gate token takes only the gate's two paths, the rest of /admin is the admin API", async () => {
  const lines: Record<string, unknown>[] = [];
  const app = createApp({
    logger: new Logger({
      clock: new FakeClock(T0),
      sink: (line) => lines.push(JSON.parse(line)),
    }),
    api: { clock: new FakeClock(T0) },
    deploy: { state: new DeployState(), games: () => [], token: TOKEN },
  });
  // Not a gate path: the API answers (no such route), not the gate.
  const unknown = await app.handler(admin("/admin/nope"));
  assertEquals(unknown.status, 404);
  await unknown.body?.cancel();
  // A real admin API route: the gate token is no admin session, and the
  // request is judged by the API's policy rather than the gate.
  const errors = await app.handler(admin("/admin/errors"));
  assertEquals(errors.status, 401);
  await errors.body?.cancel();
  const routes = lines.filter((l) => l.event === "http.request").map((l) =>
    l.route
  );
  assertEquals(routes.includes("admin.denied"), false);
  assertEquals(routes.includes("admin.unmatched"), false);
});

Deno.test("announcing a deploy shows in /v1/server/status until cleared", async () => {
  const { app } = gateApp([], TOKEN);
  const status = async () =>
    await (await app.handler(new Request("http://localhost/v1/server/status")))
      .json();
  assertEquals("deployPending" in await status(), false);

  const put = await app.handler(admin("/admin/deploy-pending", {
    method: "PUT",
    body: JSON.stringify({
      expectedAt: "2026-12-23T10:02:00.000Z",
      expectedDowntime: "PT45S",
    }),
  }));
  assertEquals(put.status, 200);
  await put.body?.cancel();
  assertEquals((await status()).deployPending, {
    expectedAt: "2026-12-23T10:02:00.000Z",
    expectedDowntime: "PT45S",
  });

  const bad = await app.handler(admin("/admin/deploy-pending", {
    method: "PUT",
    body: JSON.stringify({ expectedAt: "soon" }),
  }));
  assertEquals(bad.status, 422);
  await bad.body?.cancel();

  const del = await app.handler(
    admin("/admin/deploy-pending", { method: "DELETE" }),
  );
  assertEquals(del.status, 200);
  await del.body?.cancel();
  assertEquals("deployPending" in await status(), false);
});

Deno.test("while draining writes get server.restarting, reads still work", async () => {
  const { app } = gateApp([], TOKEN);
  app.startDraining({ announce: false });
  const write = await app.handler(
    new Request("http://localhost/v1/me/devices", { method: "POST" }),
  );
  assertEquals(write.status, 503);
  assertEquals(write.headers.get("retry-after"), "5");
  assertEquals((await write.json()).code, "server.restarting");
  const read = await app.handler(
    new Request("http://localhost/v1/server/status"),
  );
  assertEquals(read.status, 200);
  await read.body?.cancel();
});

// -- the drain order ---------------------------------------------------------------------

Deno.test("drain: refuse writes, quiesce, tell the sockets, then close them", async () => {
  const h = await harness();
  const lines: Record<string, unknown>[] = [];
  const logger = new Logger({
    clock: h.sim.clock,
    sink: (line) => lines.push(JSON.parse(line)),
  });
  const state = new DeployState();
  state.recordOutage({
    from: T0,
    readyAt: T0.add(seconds(20)),
    outage: seconds(20),
    boot: seconds(5),
  });
  const app = createApp({
    logger,
    realtime: { gateway: h.gateway, catchup: h.catchup },
  });
  const cy = await h.connect("cy");
  await cy.say({ t: "sub", id: 2, game: GAME });
  cy.take();

  const order: string[] = [];
  await drainServer({
    app,
    gateway: h.gateway,
    state,
    logger,
    hooks: {
      quiesce: async () => {
        order.push(`quiesce draining=${app.draining}`);
        // No drain frame yet: in-flight work finishes first.
        order.push(`frames=${cy.take().length}`);
        await h.runtime.stop();
      },
      finish: () => {
        order.push(`finish closed=${cy.closedWith?.code}`);
      },
    },
    stopHttp: () => {
      order.push(`http closed=${cy.closedWith?.code}`);
      return Promise.resolve();
    },
    options: { linger: seconds(0), reconnectAfter: seconds(3) },
  });
  assertEquals(order, [
    "quiesce draining=true",
    "frames=0",
    `http closed=${CLOSE.goingAway}`,
    `finish closed=${CLOSE.goingAway}`,
  ]);
  assertEquals(cy.frames.at(-1), {
    t: "drain",
    expectedDowntime: "PT30S",
    reconnectAfter: "PT3S",
  });
  assertEquals(lines.map((l) => l.event), [
    "server.draining",
    "server.drained",
  ]);
  assertEquals(lines[0]!.expectedDowntime, "PT30S");
  assertEquals(lines[1]!.timedOut, false);

  // The drain also ended the sockets: new upgrades are refused.
  const refused = await app.handler(
    new Request("http://localhost/v1/ws", {
      headers: { upgrade: "websocket" },
    }),
  );
  assertEquals(refused.status, 503);
  await refused.body?.cancel();
  h.storage.close();
});

Deno.test("drain goes on when a step hangs, and says so", async () => {
  const h = await harness();
  const lines: Record<string, unknown>[] = [];
  const logger = new Logger({
    clock: h.sim.clock,
    sink: (line) => lines.push(JSON.parse(line)),
  });
  const app = createApp({
    logger,
    realtime: { gateway: h.gateway, catchup: h.catchup },
  });
  let finished = false;
  await drainServer({
    app,
    gateway: h.gateway,
    state: new DeployState(),
    logger,
    hooks: {
      quiesce: () => new Promise(() => {}),
      finish: () => {
        finished = true;
      },
    },
    stopHttp: () => Promise.resolve(),
    options: {
      quiesceTimeout: Temporal.Duration.from({ milliseconds: 20 }),
      linger: seconds(0),
    },
  });
  assert(finished);
  assertEquals(lines.at(-1)!.timedOut, true);
  await h.runtime.stop();
  h.storage.close();
});
