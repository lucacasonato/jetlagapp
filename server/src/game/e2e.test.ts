// A short whole game through the real server (SRV-13): the stack that
// `main.ts` builds, the HTTP app with real sessions, real WebSocket frames
// through the gateway, and the geo engine on the Monaco fixture map.
//
// Two teams of two. Team A hides run 1 and answers two questions, plays a
// curse and is found. Team B hides run 2 and is found. The game ends, the room
// archives and the seed is revealed. Along the way, everything the seekers
// receive is searched for what only the hider team may know (TEST-02 style).
import { assert, assertEquals, assertNotEquals } from "@std/assert";
import { minutes } from "@jetlag/time";
import {
  type PlayEvent,
  type PlayIntent,
  type PlayState,
  refold,
  type RunRecord,
} from "@jetlag/rules";
import { DEV_AUTH, parseConfig } from "../config.ts";
import { openStorage } from "../db/mod.ts";
import { instantToDb } from "../db/time.ts";
import { Logger } from "../log.ts";
import { FakeSocket, settle } from "../realtime/testing.ts";
import { createApp } from "../server.ts";
import { buildStack } from "../stack.ts";
import { SimTime } from "./time-source.ts";
import {
  monacoStore,
  type Name,
  NAMES,
  ok,
  People,
  readyMonacoRoom,
} from "./play-testing.ts";
import { EventStore } from "../db/event-store.ts";
import { eventOf } from "./actor.ts";
import { exportViewerStreams } from "./export-streams.ts";
import { decodeJson, encodeJson } from "./codec.ts";
import { foldMachine, initialPlayStateOf } from "./play-games.ts";
import { FeedReads } from "../feed/read.ts";
import { FeedService } from "../feed/service.ts";

const T0 = Temporal.Instant.from("2026-12-24T10:00:00Z");

/** Where things happen in Monaco, as `[lon, lat]`. */
const CASINO = { lat: 43.7396, lon: 7.4276 };
/** The hider's phone, to seven digits: searched for in what seekers receive. */
const HIDER_1 = { lat: 43.7295123, lon: 7.4165456 };
const HIDER_2 = { lat: 43.7345987, lon: 7.4225321 };

const CASTABLE = ["curse_right_turn", "curse_overflowing_chalice"];

Deno.test("a whole game: start, hide, ask, curse, find, score, reveal", async () => {
  const { store: mapsStore, id: mapVersionId } = await monacoStore();
  const storage = openStorage(":memory:");
  const sim = new SimTime(T0);
  const logs: string[] = [];
  const logger = new Logger({
    clock: sim.clock,
    level: "debug",
    sink: (line) => logs.push(line),
  });
  const config = { ...parseConfig({ APP_ENV: "test" }), auth: DEV_AUTH };
  const stack = await buildStack({
    config,
    storage,
    time: { clock: sim.clock, scheduler: sim.scheduler, sim },
    logger,
    mapsStore,
  });
  const main = storage.main;
  const feed = new FeedService({
    games: stack.server.feed.games,
    members: stack.server.feed.members,
    reads: new FeedReads(main),
    clock: sim.clock,
  });
  const app = createApp({
    logger,
    auth: stack.auth,
    realtime: stack.server.realtime,
    api: {
      clock: sim.clock,
      rooms: stack.rooms!,
      games: stack.server.games,
      locations: stack.server.locations,
      adminGames: stack.server.adminGames,
      feed,
    },
  });

  // -- people and the room --------------------------------------------------
  const people = new People(storage, stack.auth, T0);
  await people.signInAll();
  const { users, tokens } = people;
  const signIn = (name: Name) => people.signIn(name);
  people.seedMap(mapVersionId);
  const call = people.caller(app);
  const received = people.received;
  const { gameId, teamA } = await readyMonacoRoom(call, people, mapVersionId);

  // -- sockets ---------------------------------------------------------------
  const sockets = new Map<Name, FakeSocket>();
  const handled = new Map<Name, number>();
  /** Answers pings and `reauth`, as a client does. */
  const pump = async () => {
    for (const [name, socket] of sockets) {
      let i = handled.get(name) ?? 0;
      for (; i < socket.raw.length; i++) {
        const frame = JSON.parse(socket.raw[i]!);
        if (frame.t === "ping") await socket.say({ t: "pong" });
        if (frame.t === "reauth") {
          await signIn(name);
          await socket.say({ t: "auth", token: tokens.get(name) });
        }
      }
      handled.set(name, i);
    }
  };
  const connect = async (name: Name) => {
    const socket = new FakeSocket();
    socket.handle = stack.gateway.accept(socket);
    await socket.say({
      t: "hello",
      id: 1,
      proto: 2,
      client: "test/1",
      token: tokens.get(name),
    });
    await socket.say({ t: "sub", id: 2, game: gameId });
    sockets.set(name, socket);
    return socket;
  };
  /** Moves time in steps, so that tokens and pings are renewed on the way. */
  const advance = async (total: Temporal.Duration) => {
    let left = total;
    const step = minutes(4);
    while (
      Temporal.Duration.compare(left, Temporal.Duration.from("PT0S")) > 0
    ) {
      const now = Temporal.Duration.compare(left, step) < 0 ? left : step;
      await sim.advance(now);
      left = left.subtract(now);
      for (const name of NAMES) await signIn(name);
      await settle();
      await pump();
    }
  };

  // -- start -----------------------------------------------------------------
  const started = await ok(
    call("ada", "POST", `/v1/rooms/${gameId}/start`, { confirmed: true }),
  );
  assertEquals(started.body.hidingOrder.length, 2);
  for (const name of NAMES) await connect(name);
  const hidingOrder: string[] = started.body.hidingOrder;
  // Whoever is first hides run 1.
  const hiders1: Name[] = hidingOrder[0] === teamA
    ? ["ada", "bo"]
    : ["cy", "di"];
  const seekers1: Name[] = hidingOrder[0] === teamA
    ? ["cy", "di"]
    : ["ada", "bo"];
  const hiders2 = seekers1;
  const seekers2 = hiders1;
  const [hider1, seeker1] = [hiders1[0]!, seekers1[0]!];
  const [hider2, seeker2] = [hiders2[0]!, seekers2[0]!];

  const actor = () => stack.games.loaded.get(gameId)!;
  const play = (): PlayState => actor().state;
  const run = (): RunRecord => play().runs.at(-1)!;
  const instant = (at = sim.clock.now()) => ({ $instant: instantToDb(at) });
  const fixOf = (p: { lat: number; lon: number }) => ({
    lat: p.lat,
    lon: p.lon,
    accuracyM: 5,
    fixAt: instant(),
  });

  /** One game action over HTTP. Returns the reply, whatever the status. */
  const act = (name: Name, type: string, payload: object = {}) =>
    call(name, "POST", `/v1/games/${gameId}/intents`, { type, payload });
  const must = async (name: Name, type: string, payload: object = {}) => {
    const reply = await act(name, type, payload);
    if (reply.status !== 200) throw new Error(`${type}: ${reply.text}`);
    assertEquals(reply.body.accepted, true);
    await settle();
    return reply;
  };
  const upload = async (name: Name, p: { lat: number; lon: number }) => {
    await sockets.get(name)!.say({
      t: "loc",
      game: gameId,
      batchSeq: 0,
      fixes: [{
        at: sim.clock.now().toString({ fractionalSecondDigits: 3 }),
        lat: p.lat,
        lng: p.lon,
        acc: 5,
        src: "fg",
      }],
    });
  };

  // -- the geo engine's map --------------------------------------------------
  const lease = await stack.geo.maps.acquire(mapVersionId);
  const stationIds = lease.map.prepared.index.stations.ids;
  lease.release();
  assert(stationIds.length >= 2, "the fixture map has stations");
  const station1 = stationIds[0]!;
  const station2 = stationIds[1]!;

  // -- run 1 -----------------------------------------------------------------
  assertEquals(play().game.status, "in_progress");
  await upload(hider1, HIDER_1);
  await must(hider1, "StartHidingPeriod");
  await must(hider1, "DeclareStation", { stationId: station1 });
  await upload(hider1, HIDER_1);
  await advance(minutes(31));
  assertEquals(run().phase, "seeking");
  await upload(hider1, HIDER_1);

  // A position over HTTP, too (the uplink the courier and the web use).
  const uplink = await call(seeker1, "POST", `/v1/games/${gameId}/locations`, {
    batchSeq: 0,
    fixes: [{
      at: sim.clock.now().toString({ fractionalSecondDigits: 3 }),
      lat: CASINO.lat,
      lng: CASINO.lon,
      acc: 5,
      src: "fg",
    }],
  });
  assertEquals(uplink.status, 200);
  assertEquals(uplink.body.accepted, 1);

  // The question is computed by the real geo engine from the hider's anchor
  // position, which the server pins (the seekers never send it).
  const ask = async (catalogId: string) => {
    await must(seeker1, "AskQuestion", {
      catalogId,
      askFix: fixOf(CASINO),
      manualPin: false,
    });
    return run().questions.at(-1)!;
  };
  const pick = async () => {
    for (let i = 0; i < 5 && run().deck.offer !== null; i++) {
      const offer = run().deck.offer!;
      const castable = (c: { defId: string }) => CASTABLE.includes(c.defId);
      const ordered = [...offer.revealed].sort((a, b) =>
        Number(castable(b)) - Number(castable(a))
      );
      await must(hider1, "ResolveDrawOffer", {
        offerId: offer.id,
        keep: ordered.slice(0, offer.keep).map((c) => c.id),
      });
    }
    assertEquals(run().deck.offer, null);
  };
  let q = await ask("radar.r1");
  assertEquals(q.status, "pending");
  await must(hider1, "SendAnswer", {
    questionId: q.id,
    how: "computed",
    answerFix: fixOf(HIDER_1),
  });
  await pick();
  assertEquals(run().questions.at(-1)!.status, "closed");
  await upload(hider1, HIDER_1);
  q = await ask("radar.r2");
  await must(hider1, "SendAnswer", {
    questionId: q.id,
    how: "computed",
    answerFix: fixOf(HIDER_1),
  });
  await pick();

  // A member may not act as someone else, or send what is the server's.
  assertEquals((await act(seeker1, "ScoreRun")).status, 403);
  assertEquals(
    (await act(seeker1, "PostMessage", { channel: "everyone" })).status,
    403,
  );
  // A refusal by the rules is a problem with the rule's code.
  const refused = await act(hider1, "AskQuestion", {
    catalogId: "radar.r3",
    askFix: fixOf(CASINO),
    manualPin: false,
  });
  assertEquals(refused.status, 409);
  assertEquals(refused.body.code, "game.rule_violation");
  assert(typeof refused.body.params.rule === "string");

  // A curse, from the hand the answers earned.
  const hand = () => run().deck.hand;
  assert(hand().length >= 2, `hand has ${hand().length} cards`);
  const curse = hand().find((c) => CASTABLE.includes(c.defId))!;
  await must(hider1, "CastCurse", {
    cardId: curse.id,
    discard: { cardIds: [hand().find((c) => c.id !== curse.id)!.id] },
  });
  assertEquals(run().curses.instances.length, 1);

  // Chat, through the feed routes.
  await ok(call(seeker1, "POST", `/v1/games/${gameId}/feed/messages`, {
    channel: "seekers",
    body: { kind: "text", text: "we think it is the harbour" },
  }));

  // The seekers' side of the canary: nothing the hider team alone knows.
  const needles1 = [station1, String(HIDER_1.lat), String(HIDER_1.lon)];
  const textOf = (name: Name) =>
    [...received.get(name)!, ...(sockets.get(name)?.raw ?? [])].join("\n");
  const leaks = (names: readonly Name[], needles: readonly string[]) => {
    const out: string[] = [];
    for (const name of names) {
      for (const needle of needles) {
        if (textOf(name).includes(needle)) out.push(`${name}: ${needle}`);
      }
    }
    return out;
  };
  // What the seekers can read through HTTP, too.
  for (const name of seekers1) {
    const view = await ok(call(name, "GET", `/v1/games/${gameId}/view`));
    assertEquals(view.body.role, "seeker");
    for (const s of view.body.streams) {
      await ok(
        call(name, "GET", `/v1/games/${gameId}/streams/${s.stream}?from=0`),
      );
    }
  }
  assertEquals(leaks(seekers1, needles1), []);
  // The hider team does hold them (the search can find what is there).
  assert(textOf(hider1).includes(station1), "the hider's own stream has it");

  // -- found, scored (run 1) -------------------------------------------------
  await must(seeker1, "ClaimFound");
  await must(hider1, "ConfirmFound");
  // The server scored the run by itself once settlement was done.
  assertEquals(play().runs[0]!.phase, "scored");
  assert(play().runs[0]!.scoring.score !== null);
  // Run 1 is revealed: the seekers may now read where the hider was.
  const view1 = await ok(call(seeker1, "GET", `/v1/games/${gameId}/view`));
  assertEquals(view1.body.runs[0].status, "done");
  assert(view1.body.runs[0].score !== null);

  // -- run 2: the other team hides -------------------------------------------
  assertEquals(run().index, 1);
  const needles2 = [station2, String(HIDER_2.lat), String(HIDER_2.lon)];
  await signIn(hider2);
  await upload(hider2, HIDER_2);
  await must(hider2, "StartHidingPeriod");
  await must(hider2, "DeclareStation", { stationId: station2 });
  await advance(minutes(31));
  assertEquals(run().phase, "seeking");
  await upload(hider2, HIDER_2);
  // A correction of run 1 (a pause that arrived late): both sides approve, the
  // server re-folds the log and scores the run again.
  const scoreBefore = play().runs[0]!.scoring.score!.total;
  await must(hider1, "ProposeCorrection", {
    change: {
      kind: "adjust_clock",
      runId: play().runs[0]!.id,
      delta: { $duration: "PT5M" },
    },
    reason: "a pause that arrived late",
  });
  const correctionId = play().corrections.corrections.at(-1)!.id;
  for (const name of [hiders1[1]!, seeker1, seekers1[1]!]) {
    if (play().corrections.corrections.at(-1)!.status === "applied") break;
    await must(name, "ApproveCorrection", { correctionId });
  }
  assertEquals(play().corrections.corrections.at(-1)!.status, "applied");
  assertNotEquals(play().runs[0]!.scoring.score!.total, scoreBefore);
  assert(
    stack.games.loaded.get(gameId)!.lastSeq > 0 &&
      main.prepare(
          "SELECT COUNT(*) AS n FROM game_events WHERE game_id = ? AND type = 'RunScored'",
        ).get(gameId)!["n"] === 2,
    "the run was scored again",
  );
  // The old seekers are the hiders now, and the old hiders must not learn it.
  assertEquals(leaks(seekers2, needles2), []);
  // A member leaves the game: the room stops counting them, and they read nothing more.
  const leaver = seekers2[1]!;
  await must(leaver, "LeaveGame");
  assertEquals(
    stack.rooms!.membershipOf(gameId, users.get(leaver)!),
    undefined,
  );
  assertEquals(
    (await call(leaver, "GET", `/v1/games/${gameId}/view`)).status,
    403,
  );
  await must(seeker2, "ClaimFound");
  await must(hider2, "ConfirmFound");

  // -- the end ---------------------------------------------------------------
  assertEquals(play().game.status, "completed");
  assertEquals(
    play().runs.map((r) => r.phase),
    ["scored", "scored"],
  );
  const final = await ok(call("ada", "GET", `/v1/games/${gameId}/view`));
  assertEquals(final.body.status, "completed");
  assertNotEquals(final.body.winner, null);
  assertEquals(final.body.runs.length, 2);
  const room = await ok(call("ada", "GET", `/v1/rooms/${gameId}`));
  assertEquals(room.body.status, "archived");
  assertEquals(typeof room.body.game.seed, "string");
  assertEquals(room.body.game.seed.length, 64);
  assertNotEquals(room.body.game.endedAt, null);
  // A member who is not in the game gets nothing.
  assertEquals(
    (await call(null, "GET", `/v1/games/${gameId}/view`)).status,
    401,
  );

  // The courier: a token for this game, accepted on the courier route only.
  const courier = await ok(
    call("ada", "POST", `/v1/games/${gameId}/courier-token`, {}),
  );
  const other = await call(
    null,
    "POST",
    `/v1/games/${gameId}/courier/intents`,
    { type: "LeaveGame", payload: {} },
    { authorization: `Bearer ${courier.body.token}` },
  );
  // The game is over, so the rules refuse; the token itself was good.
  assertEquals(other.status, 409);
  assertEquals(
    (await call(
      null,
      "POST",
      `/v1/games/${gameId}/intents`,
      { type: "LeaveGame", payload: {} },
      { authorization: `Bearer ${courier.body.token}` },
    )).status,
    403,
  );

  // The export holds the streams of the side the user is on now, and their own.
  const exportStreams = exportViewerStreams(main);
  for (const name of NAMES) {
    const streams = exportStreams(users.get(name)!, gameId);
    assert(streams.at(-1)!.startsWith("user_private:"));
    // Whoever left has no side any more.
    if (name === leaver) {
      assertEquals(streams.length, 1);
      continue;
    }
    assertEquals(
      streams[0],
      hiders2.includes(name) ? "hider_team" : "seeker_side",
    );
  }
  // The game replays: the stored log, with its corrections applied, folds to
  // the state the server holds (what `deno task admin game replay` checks).
  const stored = new EventStore(main).read(gameId).map((e) =>
    eventOf<PlayState, PlayIntent, PlayEvent>({ eventSchemaVersion: 1 }, e)
  );
  const replayed = refold(
    foldMachine(),
    initialPlayStateOf(main, gameId),
    stored,
  );
  assertEquals(
    JSON.stringify(encodeJson(replayed)),
    JSON.stringify(encodeJson(play())),
  );
  assert(
    stored.some((e) => e.type === "CorrectionApplied"),
    "the log has the correction",
  );
  // The geo engine's work was logged for the replay check.
  assertEquals(
    (await stack.geo.verify(gameId)).filter((c) => !c.same).length,
    0,
  );
  assert((await stack.geo.verify(gameId)).length >= 2);

  stack.push.stop();
  stack.stop();
  stack.gateway.shutdown();
  await stack.games.stop();
  storage.close();
});

Deno.test("a negative duration in an event (a reminder before a deadline) is stored and read back", () => {
  const offset = Temporal.Duration.from("-PT2M");
  const back = decodeJson(encodeJson({ offset })) as {
    offset: Temporal.Duration;
  };
  assertEquals(back.offset.toString(), "-PT2M");
});
