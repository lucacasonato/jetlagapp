// A short whole game through the real server (SRV-13): the stack that
// `main.ts` builds, the HTTP app with real sessions, real WebSocket frames
// through the gateway, and the geo engine on the Monaco fixture map.
//
// Two teams of two. Team A hides run 1 and answers two questions, plays a
// curse and is found. Team B hides run 2 and is found. The game ends, the room
// archives and the seed is revealed. Along the way, everything the seekers
// receive is searched for what only the hider team may know (TEST-02 style).
import { assert, assertEquals, assertNotEquals } from "@std/assert";
import { minutes, seconds } from "@jetlag/time";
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
import { MemoryIdempotencyStore } from "../api/idempotency.ts";
import { createApp } from "../server.ts";
import { buildStack } from "../stack.ts";
import { SimTime } from "./time-source.ts";
import {
  monacoStore,
  type Name,
  NAMES,
  nextKey,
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
import { itemOfStored } from "../realtime/wire.ts";
import type { DatabaseSync } from "node:sqlite";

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
  // Remembers which keys went through the shared store: game intents must not.
  const sharedKeys: string[] = [];
  const idempotency = new class extends MemoryIdempotencyStore {
    override begin(input: Parameters<MemoryIdempotencyStore["begin"]>[0]) {
      sharedKeys.push(input.key);
      return super.begin(input);
    }
  }();
  const app = createApp({
    logger,
    auth: stack.auth,
    realtime: stack.server.realtime,
    api: {
      idempotency,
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
  // The room keeps positions for no time after the game: the purge shows below.
  const { gameId, teamA } = await readyMonacoRoom(call, people, mapVersionId, {
    positionRetentionDays: 0,
  });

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
  /**
   * A position over HTTP, the uplink the courier and the web use. The sockets
   * of this test are not kept alive through the long steps of `advance`.
   */
  const upload = async (
    name: Name,
    p: { lat: number; lon: number },
    spd?: number,
  ) => {
    const reply = await call(name, "POST", `/v1/games/${gameId}/locations`, {
      batchSeq: 0,
      fixes: [{
        at: sim.clock.now().toString({ fractionalSecondDigits: 3 }),
        lat: p.lat,
        lng: p.lon,
        acc: 5,
        ...(spd === undefined ? {} : { spd }),
        src: "fg",
      }],
    });
    assertEquals(reply.status, 200, reply.text);
    return reply.body.accepted as number;
  };

  // -- the geo engine's map --------------------------------------------------
  const lease = await stack.geo.maps.acquire(mapVersionId);
  const stationIds = lease.map.prepared.index.stations.ids;
  lease.release();
  assert(stationIds.length >= 2, "the fixture map has stations");
  const station1 = stationIds[0]!;
  const station2 = stationIds[1]!;
  // The game holds its map version while it runs.
  assertEquals(stack.geo.maps.holds(mapVersionId), 1);

  // -- run 1 -----------------------------------------------------------------
  assertEquals(play().game.status, "in_progress");
  await upload(hider1, HIDER_1);
  await must(hider1, "StartHidingPeriod");
  // One action sent three times under one key, on both routes, a minute
  // apart: the game's own record answers, with the first receipt.
  const declare = { type: "DeclareStation", payload: { stationId: station1 } };
  const declareKey = { "idempotency-key": nextKey() };
  const declared = await call(
    hider1,
    "POST",
    `/v1/games/${gameId}/intents`,
    declare,
    declareKey,
  );
  assertEquals(declared.status, 200, declared.text);
  await settle();
  const firstReceipt = declared.body.receivedAt;
  await advance(seconds(60));
  const declaredAgain = await call(
    hider1,
    "POST",
    `/v1/games/${gameId}/intents`,
    declare,
    declareKey,
  );
  assertEquals(declaredAgain.status, 200, declaredAgain.text);
  assertEquals(declaredAgain.body, declared.body);
  const hiderCourier = await ok(
    call(hider1, "POST", `/v1/games/${gameId}/courier-token`, {}),
  );
  const declaredCourier = await call(
    null,
    "POST",
    `/v1/games/${gameId}/courier/intents`,
    declare,
    { authorization: `Bearer ${hiderCourier.body.token}`, ...declareKey },
  );
  assertEquals(declaredCourier.status, 200, declaredCourier.text);
  assertEquals(declaredCourier.body, declared.body);
  assertEquals(declaredCourier.body.receivedAt, firstReceipt);
  // The shared store never held it.
  assert(sharedKeys.length > 0);
  assert(!sharedKeys.includes(declareKey["idempotency-key"]));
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

  // The hider has no fresh fix when the next question comes, so the answer is
  // asserted. The anchor's next fresh fix checks it, without the seekers asking
  // for it (05 §4.7).
  await advance(seconds(70));
  q = await ask("radar.r3");
  await must(hider1, "SendAnswer", {
    questionId: q.id,
    how: "asserted",
    answer: { kind: "yes" },
  });
  await pick();
  assertEquals(
    run().questions.at(-1)!.answer!.provenance,
    "asserted_location_unavailable",
  );
  assertEquals(run().questions.at(-1)!.assertedChecked, false);
  await upload(hider1, HIDER_1);
  await stack.checks.settled();
  assertEquals(run().questions.at(-1)!.assertedChecked, true);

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

  // The seekers walk into the hiding zone and stay off transit: the server
  // starts the end game once the streak is long enough, and pins the anchor's
  // position as the hiding spot for the hider team.
  const zone = run().zones.at(-1)!;
  assertEquals(run().endGame, null);
  for (let i = 0; i < 7; i++) {
    await upload(seeker1, zone.center, 1.2);
    await settle();
    await stack.checks.settled();
    // One position is no streak: the rules wait for 30 seconds.
    if (i === 0) assertEquals(run().endGame, null);
    if (run().endGame !== null) break;
    await sim.advance(seconds(10));
  }
  assertEquals(run().endGame?.source, "computed");
  assertEquals(run().endGame?.hidingSpot?.lat, HIDER_1.lat);
  assertEquals(run().endGame?.hidingSpot?.lon, HIDER_1.lon);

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
    // What the hider's hand is worth is the hider team's alone.
    assertEquals(view.body.run.clock.bonuses, undefined);
    for (const s of view.body.streams) {
      await ok(
        call(name, "GET", `/v1/games/${gameId}/streams/${s.stream}?from=0`),
      );
    }
  }
  const hiderView = await ok(call(hider1, "GET", `/v1/games/${gameId}/view`));
  assertEquals(typeof hiderView.body.run.clock.bonuses.inHand, "string");
  assertEquals(leaks(seekers1, needles1), []);
  // The hider team does hold them (the search can find what is there).
  assert(textOf(hider1).includes(station1), "the hider's own stream has it");

  // No report while the run is in play, for either side, and the answer is the
  // same as for a run that does not exist.
  const runId1 = run().id;
  const reportPath = (id: string) => `/v1/games/${gameId}/runs/${id}/report`;
  for (const name of [hider1, seeker1]) {
    for (const id of [runId1, "run_nope"]) {
      const early = await call(name, "GET", reportPath(id));
      assertEquals(early.status, 404, `${name} ${id}`);
      assertEquals(early.body.code, "game.run_not_found");
    }
  }

  // -- found, scored (run 1) -------------------------------------------------
  await must(seeker1, "ClaimFound");
  await must(hider1, "ConfirmFound");
  // The server scored the run by itself once settlement was done.
  assertEquals(play().runs[0]!.phase, "scored");
  assert(play().runs[0]!.scoring.score !== null);
  // Both teams read the same report of the run now, spectators too.
  const reports1 = new Map<Name, Awaited<ReturnType<typeof ok>>["body"]>();
  for (const name of [...hiders1, ...seekers1]) {
    reports1.set(name, (await ok(call(name, "GET", reportPath(runId1)))).body);
  }
  const report1 = reports1.get(hider1)!;
  assertEquals(report1.runId, runId1);
  assertEquals(report1.index, 0);
  for (const body of reports1.values()) assertEquals(body, report1);
  assert(report1.items.length > 0);
  assert(report1.items.every((i: { runId?: string }) => i.runId === runId1));
  const scored1 = report1.items.filter((i: { type: string }) =>
    i.type === "RunScored"
  );
  assertEquals(scored1.length, 1);
  assertEquals(scored1[0].view, "revealed");
  assertEquals(scored1[0].revealedBy, "end_of_run");
  assertEquals(typeof scored1[0].data.score.total, "string");
  // What someone outside the game, or one who left, may read is nothing.
  assertEquals(
    (await call(hider1, "GET", `/v1/games/other/runs/${runId1}/report`))
      .status,
    403,
  );
  assertEquals((await call(null, "GET", reportPath(runId1))).status, 401);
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
  // The hiders of run 2 read run 1's breakdown, with the correction's newer
  // score, as the hiders of run 1 do. Run 2 has no report while it is in play.
  const after = [];
  for (const name of [...hiders2, ...seekers2]) {
    after.push((await ok(call(name, "GET", reportPath(runId1)))).body);
  }
  for (const body of after) assertEquals(body, after[0]);
  const versions = after[0].items.filter((i: { type: string }) =>
    i.type === "RunScored"
  ).map((i: { data: { version: number } }) => i.data.version);
  assertEquals(versions, [1, 2]);
  assertEquals(
    after[0].items.length > report1.items.length,
    true,
    "the correction is part of the run's timeline",
  );
  for (const name of [...hiders2, ...seekers2]) {
    const live = await call(name, "GET", reportPath(run().id));
    assertEquals(live.status, 404, name);
  }
  // A pause pins the last position of each player, whatever the client sent.
  await must(seeker2, "Pause", {
    reason: "comfort",
    resumeFixes: [{ membershipId: "forged", fixId: "fix_forged" }],
  });
  await must(seeker2, "ApproveResume");
  await must(hider2, "ApproveResume");
  assertEquals(play().game.status, "in_progress");
  const pinned = new EventStore(main).read(gameId).filter((e) =>
    e.type === "ResumePositionPinned"
  ).map((e) =>
    (decodeJson(e.payload) as {
      payload: { membershipId: string; fixId: string | null };
    }).payload
  );
  assertEquals(pinned.length, 4);
  assert(pinned.every((p) => p.fixId !== "fix_forged"));
  const named = pinned.filter((p) => p.fixId !== null);
  assert(named.length >= 2, "players who shared a position are pinned");
  for (const p of named) {
    assert(p.fixId!.startsWith(`fix_${p.membershipId}_`), p.fixId!);
  }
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
  assertEquals((await call(leaver, "GET", reportPath(runId1))).status, 403);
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
  // Log positions on /view (SRV-13c): the hider team's items carry the
  // event's seq in the game log, seekers only on end-of-run reveals.
  const logSeqs = new Map<string, number>(
    (main.prepare(
      "SELECT seq, type FROM game_events WHERE game_id = ? AND type = 'CorrectionApplied'",
    ).all(gameId) as { seq: number; type: string }[]).map((
      r,
    ) => [r.type, r.seq]),
  );
  for (const name of [hider2, seeker2]) {
    const v = await ok(call(name, "GET", `/v1/games/${gameId}/view`));
    for (const s of v.body.streams) {
      for (const item of s.items) {
        const expect = s.stream === "hider_team"
          ? item.view !== "redacted"
          : s.stream.startsWith("user_private:")
          ? false
          : item.view === "revealed" && item.revealedBy === "end_of_run";
        assertEquals(
          item.logSeq !== undefined,
          expect,
          `${name} ${s.stream} ${item.seq} ${item.type}`,
        );
        if (item.type === "CorrectionApplied" && item.logSeq !== undefined) {
          assertEquals(item.logSeq, logSeqs.get("CorrectionApplied"));
        }
      }
    }
  }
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

  // The game holds no map version once it is over.
  assertEquals(stack.geo.maps.holds(mapVersionId), 0);
  // The room chose to keep no positions: the purge pass clears them.
  const kept = () =>
    NAMES.reduce(
      (n, name) =>
        n + stack.locations.store.samples(
          gameId,
          users.get(name)!,
          T0,
          T0.add({ hours: 24 }),
        ).length,
      0,
    );
  stack.locations.flush();
  assert(kept() > 0, "positions are stored while the game is fresh");
  await advance(minutes(16));
  assertEquals(kept(), 0);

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
  // The same Idempotency-Key on the courier route and the session route is one
  // action, whichever arrives first: the second is a replay, never a conflict.
  const action = { type: "LeaveGame", payload: {} };
  const courierAuth = { authorization: `Bearer ${courier.body.token}` };
  for (const courierFirst of [true, false]) {
    const idem = { "idempotency-key": nextKey() };
    const viaCourier = () =>
      call(null, "POST", `/v1/games/${gameId}/courier/intents`, action, {
        ...courierAuth,
        ...idem,
      });
    const viaSession = () =>
      call("ada", "POST", `/v1/games/${gameId}/intents`, action, idem);
    const first = await (courierFirst ? viaCourier() : viaSession());
    const second = await (courierFirst ? viaSession() : viaCourier());
    assertEquals(first.status, 409);
    assertEquals(second.status, 409, second.text);
    assertEquals(second.body.code, first.body.code);
  }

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

  // `deno test ... -- --record-streams` rewrites the fixture the client's fold
  // tests read (packages/client/src/rules/fixtures/e2e-streams.json).
  if (Deno.args.includes("--record-streams")) recordStreams(main, gameId);

  stack.push.stop();
  stack.stop();
  stack.gateway.shutdown();
  await stack.games.stop();
  storage.close();
});

/**
 * Every stream of the game as the server stored it for each viewer class
 * (`game_stream_events`), as wire items, and the state the game started from.
 */
function recordStreams(main: DatabaseSync, gameId: string): void {
  const rows = main.prepare(
    `SELECT viewer_class, seq, source_seq, type, payload_json FROM game_stream_events
     WHERE game_id = ? ORDER BY viewer_class, seq`,
  ).all(gameId) as {
    viewer_class: string;
    seq: number;
    source_seq: number;
    type: string;
    payload_json: string;
  }[];
  const streams: Record<string, unknown[]> = {};
  for (const r of rows) {
    (streams[r.viewer_class] ??= []).push(
      itemOfStored(
        r.viewer_class,
        r.seq,
        r.source_seq,
        r.type,
        JSON.parse(r.payload_json),
      ),
    );
  }
  Deno.writeTextFileSync(
    new URL(
      "../../../packages/client/src/rules/fixtures/e2e-streams.json",
      import.meta.url,
    ),
    JSON.stringify(
      { initial: encodeJson(initialPlayStateOf(main, gameId)), streams },
    ) + "\n",
  );
}

Deno.test("a negative duration in an event (a reminder before a deadline) is stored and read back", () => {
  const offset = Temporal.Duration.from("-PT2M");
  const back = decodeJson(encodeJson({ offset })) as {
    offset: Temporal.Duration;
  };
  assertEquals(back.offset.toString(), "-PT2M");
});
