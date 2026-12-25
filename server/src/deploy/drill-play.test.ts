// The deploy drill (PLAT-06) on the real play machine, in one process: a game
// in the seeking phase with a question waiting for its answer, a seeker on a
// real WebSocket, the gate, a SIGTERM-style drain, an outage, a second boot on
// the same volume and the client resuming from its last sequence number.
//
// This is the stack `main.ts` builds (`buildStack`), started by the real
// `startServer`. Only the clock is simulated, so the outage is exact. The
// same steps against staging are in `tools/deploy-gate/src/main.ts`.
import { assert, assertEquals } from "@std/assert";
import { type ServerFrame, zServerFrame } from "@jetlag/api/realtime";
import { minutes } from "@jetlag/time";
import { DEV_AUTH, parseConfig } from "../config.ts";
import { openStorage } from "../db/mod.ts";
import { instantToDb } from "../db/time.ts";
import type { MemoryBlobStore } from "../drivers/blob.ts";
import {
  monacoStore,
  type NAMES,
  People,
  readyMonacoRoom,
} from "../game/play-testing.ts";
import { SimTime } from "../game/time-source.ts";
import { buildStack } from "../stack.ts";
import { startServer } from "../start.ts";
import { ciBearer, FakeGithub, testCiAuth } from "../auth/ci-testing.ts";
import { checkpointAndClose, recordBootOutage } from "./mod.ts";

const T0 = Temporal.Instant.from("2026-12-24T10:00:00Z");
const HIDER = { lat: 43.7295123, lon: 7.4165456 };
const CASINO = { lat: 43.7396, lon: 7.4276 };

/** One process lifetime on a volume, started the way `main.ts` starts it. */
async function boot(
  dir: string,
  now: Temporal.Instant,
  mapsStore: MemoryBlobStore,
) {
  const storage = openStorage(dir);
  const sim = new SimTime(now);
  const github = await FakeGithub.create(sim.clock);
  const config = {
    ...parseConfig({
      APP_ENV: "test",
      HOST: "127.0.0.1",
      PORT: "0",
    }),
    auth: DEV_AUTH,
  };
  const lines: Record<string, unknown>[] = [];
  const stack = await buildStack({
    config,
    storage,
    time: { clock: sim.clock, scheduler: sim.scheduler, sim },
    logger: new (await import("../log.ts")).Logger({
      clock: sim.clock,
      sink: (line) => lines.push(JSON.parse(line)),
    }),
    mapsStore,
    // Simulated minutes pass in no real time, so the client could not answer
    // the pings in between. Pings have their own tests.
    gateway: { heartbeat: minutes(600) },
  });
  const server = startServer(config, {
    clock: sim.clock,
    storage,
    ci: testCiAuth(github, { db: storage.main, clock: sim.clock }),
    sink: (line) => lines.push(JSON.parse(line)),
    ...stack.server,
    deploy: {
      games: () => stack.games.loaded.values(),
      hooks: {
        quiesce: () => stack.games.stop(),
        finish: () => {
          stack.stop();
          return checkpointAndClose(storage, server.logger);
        },
      },
      drain: { linger: Temporal.Duration.from({ milliseconds: 50 }) },
    },
  });
  recordBootOutage({
    window: stack.boot.window,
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
  return { storage, sim, stack, server, lines, base, admin };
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

  of<T extends ServerFrame["t"]>(t: T): Extract<ServerFrame, { t: T }>[] {
    return this.frames.filter((f) => f.t === t) as Extract<
      ServerFrame,
      { t: T }
    >[];
  }

  async join(token: string, game: string, seq?: number): Promise<void> {
    this.send({ t: "hello", id: 1, proto: 2, client: "drill/1", token });
    await this.until(() => this.of("welcome").length > 0, "welcome");
    this.send({
      t: "sub",
      id: 2,
      game,
      ...(seq === undefined ? {} : { from: [{ stream: "seeker_side", seq }] }),
    });
    await this.until(() => this.of("subOk").length > 0, "subOk");
  }
}

Deno.test("a deploy of a running game: gate, drain, outage, resume, and the answer deadline extended", async () => {
  const dir = await Deno.makeTempDir();
  const { store: mapsStore, id: mapVersionId } = await monacoStore();
  try {
    // -- process A: a game in the seeking phase with a question open ----------
    const a = await boot(dir, T0, mapsStore);
    const people = new People(a.storage, a.stack.auth, T0);
    await people.signInAll();
    people.seedMap(mapVersionId);
    const call = people.caller(a.server.app);
    const { gameId, teamA } = await readyMonacoRoom(
      call,
      people,
      mapVersionId,
    );
    const started = await call("ada", "POST", `/v1/rooms/${gameId}/start`, {
      confirmed: true,
    });
    assertEquals(started.status, 200);
    const hiders = started.body.hidingOrder[0] === teamA
      ? ["ada", "bo"] as const
      : ["cy", "di"] as const;
    const seekers = started.body.hidingOrder[0] === teamA
      ? ["cy", "di"] as const
      : ["ada", "bo"] as const;
    const act = async (
      name: typeof NAMES[number],
      type: string,
      payload: object = {},
    ) => {
      const reply = await call(name, "POST", `/v1/games/${gameId}/intents`, {
        type,
        payload,
      });
      assertEquals(reply.status, 200, reply.text);
    };
    const fix = {
      lat: CASINO.lat,
      lon: CASINO.lon,
      accuracyM: 5,
      fixAt: { $instant: instantToDb(a.sim.clock.now()) },
    };

    const lease = await a.stack.geo.maps.acquire(mapVersionId);
    const station = lease.map.prepared.index.stations.ids[0]!;
    lease.release();
    await act(hiders[0], "StartHidingPeriod");
    await act(hiders[0], "DeclareStation", { stationId: station });
    await a.sim.advance(minutes(31));
    await people.signInAll();
    // The hider's phone uploads its position, so the answer can be computed.
    const upload = await call(
      hiders[0],
      "POST",
      `/v1/games/${gameId}/locations`,
      {
        batchSeq: 0,
        fixes: [{
          at: a.sim.clock.now().toString({ fractionalSecondDigits: 3 }),
          lat: HIDER.lat,
          lng: HIDER.lon,
          acc: 5,
          src: "fg",
        }],
      },
    );
    assertEquals(upload.body.accepted, 1);

    const cy = await Client.open(a.base);
    await cy.join(people.tokens.get(seekers[0])!, gameId);
    await act(seekers[0], "AskQuestion", {
      catalogId: "radar.r1",
      askFix: { ...fix, fixAt: { $instant: instantToDb(a.sim.clock.now()) } },
      manualPin: false,
    });
    const actor = a.stack.games.loaded.get(gameId)!;
    await cy.until(() => cy.of("ev").length >= 1, "the question event");
    assertEquals(cy.of("ev")[0]!.s, "seeker_side");

    // -- the gate: quiet, then not quiet 2 min before the answer is due ----------
    const early = await a.admin("/admin/deploy-readiness");
    assertEquals([early.status, early.body.quiet, early.body.games], [
      200,
      true,
      1,
    ]);
    // The reminders come first. The answer deadline is the step after them.
    let deadline = actor.deadlines().find((d) =>
      d.kind === "question_deadline"
    );
    for (let i = 0; i < 6 && deadline === undefined; i++) {
      await a.sim.advanceTo(actor.deadlines()[0]!.at);
      deadline = actor.deadlines().find((d) => d.kind === "question_deadline");
    }
    assert(deadline !== undefined, "an answer is due");
    await a.sim.advanceTo(deadline.at.subtract(minutes(1)));
    await new Promise((resolve) => setTimeout(resolve, 100));
    const lastSeq = cy.of("ev").at(-1)!.seq;
    const late = await a.admin("/admin/deploy-readiness");
    assertEquals(late.body.quiet, false);
    assertEquals(late.body.critical, [{
      gameId,
      kind: "question_deadline",
      at: deadline!.at.toString().replace("Z", ".000Z"),
    }]);

    // -- SIGTERM: drain. The client is told, then the socket goes away ----------
    const lastHeartbeat = a.sim.clock.now();
    await a.server.shutdown();
    await cy.until(() => cy.closed !== undefined, "socket close");
    assertEquals(cy.of("drain").length, 1);
    assertEquals(cy.closed!.code, 1001);

    // -- the outage: 3 min with no process. The deadline falls inside it ------
    const bootAt = lastHeartbeat.add(minutes(3));
    const b = await boot(dir, bootAt, mapsStore);
    const outage = b.server.deploy.lastOutage!;
    assertEquals(outage.from.toString(), lastHeartbeat.toString());
    assertEquals(outage.outage.total("seconds"), 180);
    const report = await b.admin("/admin/deploy-readiness");
    assertEquals(report.body.lastOutage.outage, "PT3M");

    // The answer moved by the outage and is still open, on the game as it
    // was loaded from the volume and the log.
    const actorB = b.stack.games.loaded.get(gameId)!;
    const moved = actorB.deadlines().find((d) =>
      d.kind === "question_deadline"
    );
    assert(moved !== undefined, "the answer is still due");
    assertEquals(
      moved!.at.toString(),
      deadline!.at.add(minutes(3)).toString(),
    );

    // -- the client resumes from its last seq -----------------------------------
    const session = await b.stack.auth.sessions.createSession(
      people.users.get(seekers[0])!,
      { platform: "ios" },
    );
    const resumed = await Client.open(b.base);
    await resumed.join(session.accessToken, gameId, lastSeq);
    await resumed.until(() => resumed.of("evs").length > 0, "catch-up batch");
    const items = resumed.of("evs").flatMap((f) => f.items);
    // No event is repeated, and none is missing: the first is the next seq.
    assertEquals(resumed.of("evs")[0]!.from, lastSeq + 1);
    assertEquals(items[0]!.seq, lastSeq + 1);
    assert(
      items.some((i) => i.type === "QuestionDeadlinesExtended"),
      `the extension was sent: ${items.map((i) => i.type)}`,
    );
    // The deadline expires at the moved time, not before.
    await b.sim.advanceTo(moved!.at.subtract(Temporal.Duration.from("PT1S")));
    const before = resumed.of("ev").length;
    await b.sim.advanceTo(moved!.at);
    await resumed.until(
      () => resumed.of("ev").length > before,
      "the deadline event",
    );
    await b.server.shutdown();
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});
