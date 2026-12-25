// The deploy drill (PLAT-06), run in one process: a running game, a seeker on
// a real WebSocket, the gate, SIGTERM-style drain, an outage, a second boot on
// the same volume, and the client resuming from its last sequence number.
//
// It uses the real `startServer`, gateway, runtime, heartbeat and outage
// grace. Only the clock is simulated, so the outage is exact. The same steps
// against staging are in `tools/deploy-gate/src/main.ts`.
import { assertEquals } from "@std/assert";
import { type ServerFrame, zServerFrame } from "@jetlag/api/realtime";
import { hours, minutes } from "@jetlag/time";
import { parseConfig } from "../config.ts";
import { openTestStorage } from "../game/testing.ts";
import { quizDefinition, quizMachine } from "../game/testing.ts";
import type { QuizEvent, QuizIntent, QuizState } from "../game/testing.ts";
import { GameRuntime } from "../game/runtime.ts";
import { SimTime } from "../game/time-source.ts";
import { member, testGame } from "../push/testing.ts";
import { FakeVerifier, GAME, membersByName, T0 } from "../realtime/testing.ts";
import {
  RealtimeGateway,
  runtimeDirectory,
  StreamCatchup,
  StreamStore,
} from "../realtime/mod.ts";
import { startServer } from "../start.ts";
import { ciBearer, FakeGithub, testCiAuth } from "../auth/ci-testing.ts";
import { checkpointAndClose, recordBootOutage } from "./mod.ts";

// The quiz machine's `answer` deadline stands in for a question deadline (a
// player obligation, extended by the outage); `door` is a physical-world one.
const definition: typeof quizDefinition = {
  ...quizDefinition,
  machine: {
    ...quizMachine,
    nextDeadlines: (state: QuizState) =>
      quizMachine.nextDeadlines(state).map((d) =>
        d.kind === "answer" ? { ...d, kind: "question_deadline" } : d
      ),
  },
};

/** One process lifetime on a volume, started the way `main.ts` starts it. */
async function boot(dir: string, now: Temporal.Instant) {
  const storage = openTestStorage(dir, [GAME]);
  const sim = new SimTime(now);
  const github = await FakeGithub.create(sim.clock);
  const runtime = new GameRuntime<QuizState, QuizIntent, QuizEvent>({
    storage,
    clock: sim.clock,
    scheduler: sim.scheduler,
    definition,
  });
  const report = await runtime.start();

  const verifier = new FakeVerifier();
  verifier.add("cy");
  const games = runtimeDirectory(runtime, () => testGame());
  const streams = new StreamStore(storage.main);
  const gateway = new RealtimeGateway({
    clock: sim.clock,
    scheduler: sim.scheduler,
    sessions: verifier,
    games,
    members: membersByName,
    streams,
    // Simulated minutes pass in no real time, so the client could not answer
    // the pings in between. Pings have their own tests.
    heartbeat: hours(1),
  });
  const lines: Record<string, unknown>[] = [];
  const server = startServer(
    parseConfig({
      APP_ENV: "test",
      HOST: "127.0.0.1",
      PORT: "0",
    }),
    {
      clock: sim.clock,
      storage,
      ci: testCiAuth(github, { db: storage.main, clock: sim.clock }),
      sink: (line) => lines.push(JSON.parse(line)),
      realtime: {
        gateway,
        catchup: new StreamCatchup({ games, members: membersByName, streams }),
      },
      deploy: {
        games: () => runtime.loaded.values(),
        hooks: {
          quiesce: () => runtime.stop(),
          finish: () => checkpointAndClose(storage, server.logger),
        },
        drain: { linger: Temporal.Duration.from({ milliseconds: 50 }) },
      },
    },
  );
  recordBootOutage({
    window: report.window,
    readyAt: sim.clock.now(),
    state: server.deploy,
    logger: server.logger,
  });
  const base = `http://127.0.0.1:${server.port}`;
  let bearer: Promise<string> | undefined;
  const admin = async (path: string, init: RequestInit = {}) => {
    bearer ??= ciBearer(fetch, github, "deploy", base);
    const res = await fetch(base + path, {
      ...init,
      headers: {
        authorization: `Bearer ${await bearer}`,
        ...(init.body === undefined
          ? {}
          : { "content-type": "application/json" }),
      },
    });
    return { status: res.status, body: await res.json() };
  };
  return { storage, sim, runtime, server, lines, base, admin };
}

/** A real WebSocket that keeps every frame, checked against the protocol. */
class Client {
  readonly frames: ServerFrame[] = [];
  closed: { code: number } | undefined;
  readonly #socket: WebSocket;
  readonly #waiters: (() => void)[] = [];

  private constructor(socket: WebSocket) {
    this.#socket = socket;
    socket.onmessage = (event) => {
      const frame = zServerFrame.parse(JSON.parse(event.data));
      this.frames.push(frame);
      // A client answers pings, or the server drops it after two misses.
      if (frame.t === "ping") this.send({ t: "pong" });
      this.#wake();
    };
    socket.onclose = (event) => {
      this.closed = { code: event.code };
      this.#wake();
    };
  }

  #wake() {
    for (const waiter of this.#waiters.splice(0)) waiter();
  }

  static async open(base: string): Promise<Client> {
    const socket = new WebSocket(base.replace("http", "ws") + "/v1/ws");
    const client = new Client(socket);
    await new Promise<void>((resolve, reject) => {
      socket.onopen = () => resolve();
      socket.onerror = () => reject(new Error("socket error"));
    });
    return client;
  }

  send(frame: unknown): void {
    this.#socket.send(JSON.stringify(frame));
  }

  /** Resolves when `ready()` is true. Fails after 3 s of real time. */
  async until(ready: () => boolean, what: string): Promise<void> {
    const deadline = performance.now() + 3000;
    while (!ready()) {
      if (performance.now() > deadline) throw new Error(`timed out: ${what}`);
      await new Promise<void>((resolve) => {
        this.#waiters.push(resolve);
        setTimeout(resolve, 50);
      });
    }
  }

  of<T extends ServerFrame["t"]>(
    t: T,
  ): Extract<ServerFrame, { t: T }>[] {
    return this.frames.filter((f) => f.t === t) as Extract<
      ServerFrame,
      { t: T }
    >[];
  }

  /** Says hello as `cy` and subscribes, resuming after `seq` if given. */
  async join(seq?: number): Promise<void> {
    this.send({
      t: "hello",
      id: 1,
      proto: 2,
      client: "drill/1",
      token: "tok-cy",
    });
    await this.until(() => this.of("welcome").length > 0, "welcome");
    this.send({
      t: "sub",
      id: 2,
      game: GAME,
      ...(seq === undefined ? {} : { from: [{ stream: "seeker_side", seq }] }),
    });
    await this.until(() => this.of("subOk").length > 0, "subOk");
  }
}

Deno.test("a deploy: gate, drain, outage, resume, and deadlines extended", async () => {
  const dir = await Deno.makeTempDir();
  try {
    // -- process A: a game with an answer due in 10 min and a door in 9.5 ----------------
    const a = await boot(dir, T0);
    const cy = await Client.open(a.base);
    await cy.join();
    const actor = (await a.runtime.actor(GAME))!;
    const asked = await actor.submit({
      intent: {
        type: "Ask",
        payload: {
          answerBy: T0.add(minutes(10)),
          doorBy: T0.add({ minutes: 9, seconds: 30 }),
        },
        intentId: "ask-1",
      },
      userId: "usr_ada",
      actor: member("ada"),
    });
    assertEquals(asked.ok, true);

    await cy.until(() => cy.of("ev").length >= 1, "the Asked event");
    const lastSeq = cy.of("ev").at(-1)!.seq;
    assertEquals([cy.of("ev")[0]!.s, cy.of("ev")[0]!.type], [
      "seeker_side",
      "Asked",
    ]);

    // -- the gate: quiet, then not quiet 90 s before the answer is due ------------------
    await a.sim.advance(minutes(3));
    const early = await a.admin("/admin/deploy-readiness");
    assertEquals([early.status, early.body.quiet, early.body.games], [
      200,
      true,
      1,
    ]);
    await a.sim.advance(Temporal.Duration.from({ minutes: 5, seconds: 30 }));
    const late = await a.admin("/admin/deploy-readiness");
    assertEquals(late.body.quiet, false);
    assertEquals(late.body.critical, [{
      gameId: GAME,
      kind: "question_deadline",
      at: "2026-12-23T10:10:00.000Z",
    }]);

    // The gate announces the deploy. Clients can read it from the status route.
    const announced = await a.admin("/admin/deploy-pending", {
      method: "PUT",
      body: JSON.stringify({
        expectedAt: "2026-12-23T10:09:00.000Z",
        expectedDowntime: "PT45S",
      }),
    });
    assertEquals(announced.status, 200);
    const status = await (await fetch(`${a.base}/v1/server/status`)).json();
    assertEquals(status.deployPending, {
      expectedAt: "2026-12-23T10:09:00.000Z",
      expectedDowntime: "PT45S",
    });

    // -- SIGTERM: drain. The client is told, then the socket goes away ------------------
    const lastHeartbeat = a.sim.clock.now();
    await a.server.shutdown();
    await cy.until(() => cy.closed !== undefined, "socket close");
    const drain = cy.of("drain");
    assertEquals(drain, [{
      t: "drain",
      expectedDowntime: "PT45S",
      reconnectAfter: "PT2S",
    }]);
    assertEquals(cy.closed!.code, 1001);
    assertEquals(
      a.lines.map((l) => l.event).filter((e) =>
        String(e).startsWith("server.")
      ),
      [
        "server.starting",
        "server.listening",
        "server.draining",
        "server.drained",
        "server.stopped",
      ],
    );

    // -- the outage: 3 min with no process. Both deadlines fall inside it -----------------
    const bootAt = lastHeartbeat.add(minutes(3));
    const b = await boot(dir, bootAt);

    // The measured outage is the window the grace used: last heartbeat to ready.
    const outage = b.server.deploy.lastOutage!;
    assertEquals(outage.from.toString(), lastHeartbeat.toString());
    assertEquals(outage.outage.total("seconds"), 180);
    const logged = b.lines.find((l) => l.event === "deploy.outage")!;
    assertEquals(logged.outage, "PT3M");
    const report = await b.admin("/admin/deploy-readiness");
    assertEquals(report.body.lastOutage.outage, "PT3M");
    // The answer moved from 10:10 to 10:13, and the gate sees the new time.
    assertEquals(report.body.critical.map((c: { at: string }) => c.at), [
      "2026-12-23T10:13:00.000Z",
    ]);

    // -- the client resumes from its last seq ------------------------------------------
    const resumed = await Client.open(b.base);
    await resumed.join(lastSeq);
    await resumed.until(() => resumed.of("evs").length > 0, "catch-up batch");
    const items = resumed.of("evs").flatMap((f) => f.items);
    assertEquals(
      items.map((i) => [i.seq, i.type]),
      [[lastSeq + 1, "OutageGranted"], [lastSeq + 2, "DoorExpired"]],
    );
    // No event is repeated, and none is missing.
    assertEquals(resumed.of("evs")[0]!.from, lastSeq + 1);
    const granted = items[0]!;
    assertEquals(
      (granted.data as { extendBy: string }).extendBy,
      "PT3M",
    );
    // The physical-world door fired at its scheduled time, not when the server came back.
    assertEquals(items[1]!.at, "2026-12-23T10:09:30.000Z");

    // The answer deadline moved by the outage and is still open.
    const actorB = (await b.runtime.actor(GAME))!;
    assertEquals(
      actorB.deadlines().map((d) => [d.kind, d.at.toString()]),
      [["question_deadline", "2026-12-23T10:13:00Z"]],
    );
    // It expires at 10:13, not at 10:10, live on the resumed socket.
    await b.sim.advanceTo(Temporal.Instant.from("2026-12-23T10:12:59Z"));
    assertEquals(resumed.of("ev").length, 0);
    await b.sim.advanceTo(Temporal.Instant.from("2026-12-23T10:13:00Z"));
    await resumed.until(() => resumed.of("ev").length > 0, "AnswerExpired");
    const expired = resumed.of("ev")[0]!;
    assertEquals(
      [expired.type, expired.seq, expired.at],
      ["AnswerExpired", lastSeq + 3, "2026-12-23T10:13:00.000Z"],
    );

    resumed.send({ t: "unsub", id: 3, game: GAME });
    await b.server.shutdown();
    await resumed.until(() => resumed.closed !== undefined, "socket close");
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});
