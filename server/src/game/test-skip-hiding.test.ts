// `TestSkipHiding` through the whole server (SCR-07a testing): a player ends
// the hiding period once the hider team has confirmed its station. Allowed on
// every `APP_ENV` but production, refused before the station is confirmed, and
// what it leaves behind is what the hiding timeout leaves.
import { assert, assertEquals, assertNotEquals } from "@std/assert";
import { minutes } from "@jetlag/time";
import type { PlayEvent, PlayState, RunRecord } from "@jetlag/rules";
import { type AppEnv, DEV_AUTH, parseConfig } from "../config.ts";
import { openStorage } from "../db/mod.ts";
import { Logger } from "../log.ts";
import { createApp } from "../server.ts";
import { buildStack } from "../stack.ts";
import { MemoryIdempotencyStore } from "../api/idempotency.ts";
import { SimTime } from "./time-source.ts";
import {
  monacoStore,
  type Name,
  ok,
  People,
  readyMonacoRoom,
  type Reply,
} from "./play-testing.ts";
import { EventStore } from "../db/event-store.ts";
import { eventOf } from "./actor.ts";
import { instantToDb } from "../db/time.ts";

const T0 = Temporal.Instant.from("2026-12-24T10:00:00Z");

/** A started game on the Monaco map, in the hiding period. */
async function world(appEnv: AppEnv) {
  const { store: mapsStore, id: mapVersionId } = await monacoStore();
  const storage = openStorage(":memory:");
  const sim = new SimTime(T0);
  const logger = new Logger({ clock: sim.clock, sink: () => {} });
  const config = {
    ...parseConfig({ APP_ENV: "test" }),
    appEnv,
    auth: DEV_AUTH,
  };
  const stack = await buildStack({
    config,
    storage,
    time: { clock: sim.clock, scheduler: sim.scheduler, sim },
    logger,
    mapsStore,
  });
  const app = createApp({
    logger,
    auth: stack.auth,
    realtime: stack.server.realtime,
    api: {
      idempotency: new MemoryIdempotencyStore(),
      clock: sim.clock,
      rooms: stack.rooms!,
      games: stack.server.games,
      locations: stack.server.locations,
      adminGames: stack.server.adminGames,
    },
  });
  const people = new People(storage, stack.auth, T0);
  await people.signInAll();
  people.seedMap(mapVersionId);
  const call = people.caller(app);
  const { gameId, teamA } = await readyMonacoRoom(call, people, mapVersionId);
  const started = await ok(
    call("ada", "POST", `/v1/rooms/${gameId}/start`, { confirmed: true }),
  );
  const hiderTeamA = started.body.hidingOrder[0] === teamA;
  const hider: Name = hiderTeamA ? "ada" : "cy";
  const seeker: Name = hiderTeamA ? "cy" : "ada";
  const lease = await stack.geo.maps.acquire(mapVersionId);
  const station = lease.map.prepared.index.stations.ids[0]!;
  lease.release();

  const act = (name: Name, type: string, payload: object = {}) =>
    call(name, "POST", `/v1/games/${gameId}/intents`, { type, payload });
  const state = (): PlayState => stack.games.loaded.get(gameId)!.state;
  const run = (): RunRecord => state().runs.at(-1)!;

  await ok(act(hider, "StartHidingPeriod"));
  return {
    sim,
    act,
    state,
    run,
    hider,
    seeker,
    station,
    gameId,
    storage,
    async declare() {
      await ok(act(hider, "DeclareStation", { stationId: station }));
    },
    events(): PlayEvent[] {
      return new EventStore(storage.main).read(gameId).map((e) =>
        eventOf({ eventSchemaVersion: 1 }, e) as PlayEvent
      );
    },
    async stop() {
      stack.stop();
      await stack.games.stop();
      storage.close();
    },
  };
}

type World = Awaited<ReturnType<typeof world>>;

/** The rule a refused intent names. */
const ruleOf = (reply: Reply) => reply.body?.params?.rule ?? reply.body?.code;

for (const appEnv of ["local", "test", "staging"] as const) {
  Deno.test(`APP_ENV=${appEnv}: a player skips the rest of the hiding period`, async () => {
    const w = await world(appEnv);
    try {
      await w.declare();
      await w.sim.advance(minutes(5));
      assertEquals(w.run().phase, "hiding_period");
      const before = w.events().length;
      // The seekers cannot see the station, but the server judges the state.
      const reply = await w.act(w.seeker, "TestSkipHiding");
      assertEquals(reply.status, 200, reply.text);
      assertEquals(w.run().phase, "seeking");
      assertEquals(
        w.events().slice(before).map((e) => e.type),
        ["TestHidingSkipped", "HidingPeriodEnded", "ZoneChanged"],
      );
      // At the server's clock, not the one the hiding period would have ended on.
      const ended = w.events().find((e) => e.type === "HidingPeriodEnded")!;
      assertEquals(instantToDb(ended.at), instantToDb(w.sim.clock.now()));
      assertEquals(
        w.run().seekingStartedAt?.toString(),
        w.sim.clock.now().toString(),
      );
    } finally {
      await w.stop();
    }
  });
}

Deno.test("APP_ENV=production: the server refuses it, whoever asks and whenever", async () => {
  const w = await world("production");
  try {
    await w.declare();
    const before = w.events().length;
    for (const name of [w.hider, w.seeker]) {
      const reply = await w.act(name, "TestSkipHiding");
      assertEquals(reply.status, 409, reply.text);
      assertEquals(ruleOf(reply), "error.test_tools_disabled");
    }
    // Nothing was written, and the period is still running.
    assertEquals(w.events().length, before);
    assertEquals(w.run().phase, "hiding_period");
    await w.sim.advance(minutes(31));
    assertEquals(w.run().phase, "seeking");
    assert(!w.events().some((e) => e.type === "TestHidingSkipped"));
  } finally {
    await w.stop();
  }
});

Deno.test("it is refused until the hider team has confirmed its station", async () => {
  const w = await world("staging");
  try {
    const before = w.events().length;
    const reply = await w.act(w.seeker, "TestSkipHiding");
    assertEquals(reply.status, 409, reply.text);
    assertEquals(ruleOf(reply), "error.station_not_declared");
    assertEquals(w.events().length, before);
    assertEquals(w.run().phase, "hiding_period");
    await w.declare();
    await ok(w.act(w.hider, "TestSkipHiding"));
    assertEquals(w.run().phase, "seeking");
    // Once it is over, there is nothing left to skip.
    const again = await w.act(w.hider, "TestSkipHiding");
    assertEquals(again.status, 409);
    assertEquals(ruleOf(again), "error.hiding_period_not_running");
  } finally {
    await w.stop();
  }
});

/** What a run holds about its end, without the moments it happened at. */
function endOfRun(r: RunRecord) {
  return {
    phase: r.phase,
    station: r.station,
    zones: r.zones.map((z) => ({ ...z, validFrom: null })),
    stoppedAt: r.stoppedAt,
    claim: r.claim,
  };
}

Deno.test("the state after a skip is the state after the timeout", async () => {
  const skipped = await world("staging");
  const natural = await world("staging");
  try {
    for (const w of [skipped, natural]) await w.declare();
    await skipped.sim.advance(minutes(10));
    await ok(skipped.act(skipped.seeker, "TestSkipHiding"));
    await natural.sim.advance(minutes(31));
    assertEquals(natural.run().phase, "seeking");

    assertEquals(endOfRun(skipped.run()), endOfRun(natural.run()));
    assertEquals(skipped.state().game.status, natural.state().game.status);
    // The same events, but the audit one and the actor of the skip.
    const names = (w: World) =>
      w.events().map((e) => e.type).filter((t) => t !== "TestHidingSkipped");
    assertEquals(names(skipped), names(natural));
    const endOf = (w: World) =>
      w.events().filter((e) =>
        e.type === "HidingPeriodEnded" || e.type === "ZoneChanged"
      ).map((e) => ({ type: e.type, actor: e.actor }));
    assertEquals(endOf(skipped), endOf(natural));
    assertNotEquals(
      skipped.events().find((e) => e.type === "HidingPeriodEnded")!.at
        .toString(),
      natural.events().find((e) => e.type === "HidingPeriodEnded")!.at
        .toString(),
    );
  } finally {
    await skipped.stop();
    await natural.stop();
  }
});
