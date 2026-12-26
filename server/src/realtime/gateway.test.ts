// Protocol tests for the realtime gateway (05 §4.4): handshake, auth,
// subscriptions with server-chosen viewer classes, dense sequences, resume,
// heartbeats, reauth, drain, backpressure and location frames.
import { assert, assertEquals, assertNotEquals } from "@std/assert";
import { CLOSE, type ServerFrame, type StreamItem } from "@jetlag/api/realtime";
import { milliseconds, seconds } from "@jetlag/time";
import { SAMPLES } from "./sentinels.ts";
import {
  type FakeSocket,
  GAME,
  type Harness,
  harness,
  settle,
  TEAM_B,
} from "./testing.ts";

const sub = (game = GAME, from?: { stream: string; seq: number }[]) => ({
  t: "sub",
  id: 2,
  game,
  ...(from === undefined ? {} : { from }),
});

const types = (frames: ServerFrame[]) => frames.map((f) => f.t);

/** Opens `name`'s socket and subscribes it to the game. */
async function subscribed(
  h: Harness,
  name: string,
  from?: { stream: string; seq: number }[],
): Promise<FakeSocket> {
  const socket = await h.connect(name);
  await socket.say(sub(GAME, from));
  return socket;
}

function items(frames: ServerFrame[], stream: string): StreamItem[] {
  return frames.flatMap((f) =>
    f.t === "evs" && f.s === stream
      ? f.items
      : f.t === "ev" && f.s === stream
      ? [f]
      : []
  );
}

const pause = () => ["GamePaused", SAMPLES.GamePaused] as const;
const hiderOnly = () =>
  ["HiderStationDeclared", SAMPLES.HiderStationDeclared] as const;

// -- hello and auth -----------------------------------------------------------

Deno.test("hello is answered with welcome: session, server time, heartbeat", async () => {
  const h = await harness();
  const socket = h.open();
  await socket.say({
    t: "hello",
    id: 7,
    proto: 2,
    client: "ios/2026.12.3",
    token: "tok-cy",
  });
  assertEquals(socket.take(), [{
    t: "welcome",
    id: 7,
    sessionId: "ses_cy",
    serverNow: "2026-12-23T10:00:00.000Z",
    minClient: "0",
    heartbeat: "PT20S",
  }]);
  assertEquals(socket.closedWith, null);
  await h.stop();
});

Deno.test("the first frame must be hello", async () => {
  const h = await harness();
  const socket = h.open();
  await socket.say(sub());
  assertEquals(socket.closedWith?.code, CLOSE.unauthenticated);
  assertEquals(socket.raw, []);
  await h.stop();
});

Deno.test("no hello within 5 s closes with 4401", async () => {
  const h = await harness();
  const socket = h.open();
  await h.sim.advance(seconds(4));
  assertEquals(socket.closedWith, null);
  await h.sim.advance(seconds(1));
  assertEquals(socket.closedWith?.code, CLOSE.unauthenticated);
  assertEquals(h.gateway.connections, 0);
  await h.stop();
});

Deno.test("a bad token closes with 4401, an unverified account with 4403", async () => {
  const h = await harness();
  const bad = h.open();
  await bad.say({
    t: "hello",
    id: 1,
    proto: 2,
    client: "t",
    token: "tok-nobody",
  });
  assertEquals(bad.closedWith?.code, CLOSE.unauthenticated);

  h.verifier.add("fay", { emailVerified: false });
  const unverified = h.open();
  await unverified.say({
    t: "hello",
    id: 1,
    proto: 2,
    client: "t",
    token: "tok-fay",
  });
  assertEquals(unverified.closedWith?.code, CLOSE.forbidden);
  await h.stop();
});

Deno.test("a protocol version outside the supported range closes with 4426", async () => {
  const h = await harness();
  for (const proto of [1, 3]) {
    const socket = h.open();
    await socket.say({
      t: "hello",
      id: 1,
      proto,
      client: "t",
      token: "tok-cy",
    });
    assertEquals(socket.closedWith?.code, CLOSE.unsupportedProtocol);
  }
  await h.stop();
});

Deno.test("garbage after hello closes with 4400; a second hello too", async () => {
  const h = await harness();
  for (const garbage of ["{not json", { t: "nope" }, { t: "sub", id: 1 }]) {
    const socket = await h.connect("cy");
    await socket.say(garbage);
    assertEquals(socket.closedWith?.code, CLOSE.badFrame);
  }
  const twice = await h.connect("cy");
  await twice.say({
    t: "hello",
    id: 9,
    proto: 2,
    client: "t",
    token: "tok-cy",
  });
  assertEquals(twice.closedWith?.code, CLOSE.badFrame);

  // Binary frames and oversized frames are bad frames too.
  const binary = await h.connect("cy");
  binary.handle!.message(new Uint8Array([1]));
  assertEquals(binary.closedWith?.code, CLOSE.badFrame);
  await h.stop();
});

// -- subscribe: the server chooses the viewer class -----------------------------

Deno.test("the viewer class comes from the roster, whatever the client asks for", async () => {
  const h = await harness();
  const expected = {
    ada: "hider_team",
    bo: "hider_team",
    cy: "seeker_side",
    di: "seeker_side",
    eve: "spectator",
  } as const;
  for (const [name, view] of Object.entries(expected)) {
    const socket = await h.connect(name);
    // Extra fields a client might try are not part of the protocol.
    await socket.say({ ...sub(), view: "hider_team", class: "hider_team" });
    const [ok] = socket.take();
    assertEquals(ok?.t, "subOk");
    if (ok?.t === "subOk") {
      assertEquals(ok.view, view);
      assertEquals(ok.streams.map((s) => s.stream), [
        view,
        `user_private:${name}`,
      ]);
    }
  }
  await h.stop();
});

Deno.test("non-members and unknown games get the same refusal", async () => {
  const h = await harness();
  h.verifier.add("zed");
  const stranger = await h.connect("zed");
  await stranger.say(sub());
  const unknown = await h.connect("cy");
  await unknown.say(sub("gam_nope"));
  const expected = (id: number): ServerFrame => ({
    t: "err",
    id,
    code: "auth.forbidden",
  });
  assertEquals(stranger.take(), [expected(2)]);
  assertEquals(unknown.take(), [expected(2)]);
  // The socket stays usable.
  assertEquals(stranger.closedWith, null);
  await h.stop();
});

Deno.test("a member who left cannot subscribe", async () => {
  const h = await harness();
  await h.emit("MemberLeft", SAMPLES.MemberLeft); // cy
  const cy = await h.connect("cy");
  await cy.say(sub());
  assertEquals(cy.take()[0]?.t, "err");
  await h.stop();
});

Deno.test("a cursor for a stream of another class never opens that stream", async () => {
  const h = await harness();
  await h.emit(...hiderOnly());
  const cy = await h.connect("cy");
  await cy.say(sub(GAME, [{ stream: "hider_team", seq: 0 }]));
  const frames = cy.take();
  assertEquals(types(frames), ["subOk", "rebind"]);
  const rebind = frames[1];
  assert(rebind?.t === "rebind" && rebind.stream === "seeker_side");
  assertEquals(rebind.seq, 0);
  assertEquals(items(frames, "hider_team"), []);
  await h.stop();
});

// -- dense sequences and projections --------------------------------------------

Deno.test("seekers see a dense stream: hider-only events leave no gap and no extra frame", async () => {
  const h = await harness();
  const cy = await subscribed(h, "cy");
  const ada = await subscribed(h, "ada");
  cy.take();
  ada.take();

  await h.emit(...pause());
  await h.emit(...hiderOnly());
  await h.emit(...hiderOnly());
  await h.emit("ZoneChanged", SAMPLES.ZoneChanged);
  await h.emit(...pause());

  const seeker = cy.take();
  // Pause, the redacted zone, pause. The two station declarations never show.
  assertEquals(seeker.map((f) => f.t), ["ev", "ev", "ev"]);
  assertEquals(
    seeker.map((f) => f.t === "ev" ? [f.s, f.seq, f.type] : null),
    [
      ["seeker_side", 1, "GamePaused"],
      ["seeker_side", 2, "ZoneChanged"],
      ["seeker_side", 3, "GamePaused"],
    ],
  );
  // The hider team sees all five, dense from 1.
  const hider = items(ada.take(), "hider_team");
  assertEquals(hider.map((i) => i.seq), [1, 2, 3, 4, 5]);
  assertEquals(
    hider.map((i) => i.view),
    ["full", "full", "full", "full", "full"],
  );
  await h.stop();
});

Deno.test("log positions reach the hider team only: seekers and spectators cannot count hidden events", async () => {
  const h = await harness();
  const ada = await subscribed(h, "ada");
  const cy = await subscribed(h, "cy");
  const eve = await subscribed(h, "eve");
  for (const s of [ada, cy, eve]) s.take();

  await h.emit(...pause());
  await h.emit(...hiderOnly());
  await h.emit(...hiderOnly());
  await h.emit("ZoneChanged", SAMPLES.ZoneChanged);
  await h.emit(...pause());

  // The hider team's items carry the event's place in the game log, which
  // is not its place in the stream.
  const hider = items(ada.take(), "hider_team");
  assertEquals(hider.map((i) => i.logSeq), [1, 2, 3, 4, 5]);
  // Seekers get no position on full or redacted items, so the two events
  // they never see leave no trace in any number.
  for (
    const [socket, stream] of [[cy, "seeker_side"], [eve, "spectator"]] as const
  ) {
    for (const item of items(socket.take(), stream)) {
      assertEquals("logSeq" in item, false, `${stream} ${item.seq}`);
    }
  }
  // Catch-up over the socket and over HTTP gives the same items.
  for (const [stream, name] of [["seeker_side", "cy"], ["spectator", "eve"]]) {
    for (const item of h.streams.after(GAME, stream, 0, 50)) {
      assertEquals("logSeq" in item, false, `${name} ${stream} ${item.seq}`);
    }
  }
  const stored = h.streams.after(GAME, "hider_team", 0, 50);
  assertEquals(stored.map((i) => i.logSeq), [1, 2, 3, 4, 5]);
  assertEquals(
    stored.map((i) => [i.seq, i.logSeq]),
    hider.map((i) => [i.seq, i.logSeq]),
  );
  // A member's own stream never carries one.
  for (const name of ["ada", "cy", "eve"]) {
    for (
      const item of h.streams.after(GAME, `user_private:mem_${name}`, 0, 50)
    ) {
      assertEquals("logSeq" in item, false);
    }
  }
  await h.stop();
});

Deno.test("times on the wire are RFC 9557 strings, not storage wrappers", async () => {
  const h = await harness();
  const cy = await subscribed(h, "cy");
  cy.take();
  await h.emit("ClaimDeadlineExtended", SAMPLES.ClaimDeadlineExtended);
  const [frame] = cy.take();
  assert(frame?.t === "ev");
  assertEquals(frame.at, "2026-12-23T10:00:00.000Z");
  assertEquals(frame.data, {
    from: "2026-12-23T10:00:00.000Z",
    to: "2026-12-23T10:00:00.000Z",
    extendBy: "PT1M",
  });
  await h.stop();
});

Deno.test("user-private events go only to that member's stream", async () => {
  const h = await harness();
  const ada = await subscribed(h, "ada");
  const bo = await subscribed(h, "bo");
  ada.take();
  bo.take();
  await h.emit("ResumePositionPinned", SAMPLES.ResumePositionPinned); // ada
  const mine = ada.take();
  assertEquals(
    mine.map((f) => f.t === "ev" ? [f.s, f.seq] : null),
    [["user_private:ada", 1]],
  );
  assertEquals(bo.take(), []);
  await h.stop();
});

// -- resume ---------------------------------------------------------------------

Deno.test("resume replays what the client missed as one evs batch", async () => {
  const h = await harness();
  await h.emit(...pause());
  await h.emit(...hiderOnly());
  await h.emit(...pause());
  await h.emit(...pause());

  const cy = await h.connect("cy");
  await cy.say(sub(GAME, [{ stream: "seeker_side", seq: 1 }]));
  const frames = cy.take();
  assertEquals(types(frames), ["subOk", "evs"]);
  const subOk = frames[0];
  assert(subOk?.t === "subOk");
  assertEquals(subOk.streams[0], { stream: "seeker_side", head: 3 });
  const evs = frames[1];
  assert(evs?.t === "evs");
  assertEquals(evs.from, 2);
  assertEquals(evs.items.map((i) => i.seq), [2, 3]);

  // A client that is up to date gets nothing more, and live events follow.
  const current = await h.connect("cy");
  await current.say(sub(GAME, [{ stream: "seeker_side", seq: 3 }]));
  assertEquals(types(current.take()), ["subOk"]);
  await h.emit(...pause());
  assertEquals(
    current.take().map((f) => f.t === "ev" ? f.seq : null),
    [4],
  );
  await h.stop();
});

Deno.test("a client without a cursor only gets live events", async () => {
  const h = await harness();
  await h.emit(...pause());
  const cy = await subscribed(h, "cy");
  assertEquals(types(cy.take()), ["subOk"]);
  await h.emit(...pause());
  const [live] = cy.take();
  assert(live?.t === "ev");
  assertEquals(live.seq, 2);
  await h.stop();
});

Deno.test("catch-up over WS is capped at 200 events, then HTTP, then resync", async () => {
  const h = await harness();
  const insert = h.storage.main.prepare(
    `INSERT INTO game_stream_events (game_id, viewer_class, seq, source_seq, type, payload_json)
     VALUES (?, 'seeker_side', ?, ?, 'GamePaused', ?)`,
  );
  const body = JSON.stringify({
    at: { $instant: "2026-12-23T10:00:00.000Z" },
    view: "full",
    payload: { reason: "safety" },
  });
  h.storage.main.exec("BEGIN");
  for (let seq = 1; seq <= 5300; seq++) insert.run(GAME, seq, seq, body);
  h.storage.main.exec("COMMIT");

  const at = async (seq: number) => {
    const socket = await h.connect("cy");
    await socket.say(sub(GAME, [{ stream: "seeker_side", seq }]));
    return socket.take().slice(1);
  };
  // Exactly 200 behind: one batch.
  const batch = await at(5100);
  assertEquals(types(batch), ["evs"]);
  assertEquals(items(batch, "seeker_side").length, 200);
  // 201 behind: fetch over HTTP.
  const [catchup] = await at(5099);
  assertEquals(catchup, {
    t: "catchup",
    game: GAME,
    s: "seeker_side",
    from: 5099,
    url: "/v1/games/gam_1/streams/seeker_side?from=5099",
  });
  // 5000 behind is still HTTP, 5001 is a resync.
  assertEquals((await at(300))[0]?.t, "catchup");
  assertEquals(await at(299), [{
    t: "resync",
    game: GAME,
    s: "seeker_side",
    reason: "too_far_behind",
  }]);
  // A cursor past the head means the client's state is not ours.
  assertEquals(await at(9999), [{
    t: "resync",
    game: GAME,
    s: "seeker_side",
    reason: "cursor_ahead",
  }]);
  await h.stop();
});

Deno.test("HTTP catch-up returns the same items as the socket replay", async () => {
  const h = await harness();
  await h.emit(...pause());
  await h.emit(...hiderOnly());
  await h.emit("ZoneChanged", SAMPLES.ZoneChanged);
  await h.emit(...pause());
  for (
    const [name, stream] of [["cy", "seeker_side"], ["ada", "hider_team"], [
      "eve",
      "spectator",
    ]] as const
  ) {
    const socket = await h.connect(name);
    await socket.say(sub(GAME, [{ stream, seq: 0 }]));
    const viaSocket = items(socket.take(), stream);
    const page = await h.catchup.page({
      userId: `usr_${name}`,
      gameId: GAME,
      stream,
      from: 0,
      limit: 200,
    });
    assertEquals(page.items, viaSocket, name);
    assertEquals(page.nextFrom, null);
    assert(viaSocket.length > 0);
  }
  await h.stop();
});

Deno.test("live frames equal the stored items byte for byte", async () => {
  const h = await harness();
  const cy = await subscribed(h, "cy");
  cy.take();
  await h.emit("ZoneChanged", SAMPLES.ZoneChanged);
  await h.emit(...pause());
  const live = cy.take().map((f) => {
    assert(f.t === "ev");
    const { t: _t, game: _game, s: _s, ...item } = f;
    return item;
  });
  const stored = h.streams.after(GAME, "seeker_side", 0, 10);
  assertEquals(live, stored);
  await h.stop();
});

Deno.test("HTTP catch-up pages by limit and refuses other people's streams", async () => {
  const h = await harness();
  for (let i = 0; i < 5; i++) await h.emit(...pause());
  const page = (stream: string, from: number, limit: number, name = "cy") =>
    h.catchup.page({
      userId: `usr_${name}`,
      gameId: GAME,
      stream,
      from,
      limit,
    });

  const first = await page("seeker_side", 0, 2);
  assertEquals(first.items.map((i) => i.seq), [1, 2]);
  assertEquals([first.head, first.nextFrom], [5, 2]);
  const last = await page("seeker_side", 4, 2);
  assertEquals(last.items.map((i) => i.seq), [5]);
  assertEquals(last.nextFrom, null);

  for (const stream of ["hider_team", "spectator", "user_private:ada"]) {
    await page(stream, 0, 10).then(
      () => assert(false, `${stream} was readable`),
      (error) =>
        assertEquals((error as { code: string }).code, "auth.forbidden"),
    );
  }
  await page("seeker_side", 0, 10, "nobody").then(
    () => assert(false),
    (error) => assertEquals((error as { code: string }).code, "auth.forbidden"),
  );
  await page("seeker_side", 99, 10).then(
    () => assert(false),
    (error) =>
      assertEquals((error as { code: string }).code, "stream.resync_required"),
  );
  await h.stop();
});

// -- role changes -----------------------------------------------------------------

Deno.test("a new hider team rebinds sockets to the other stream", async () => {
  const h = await harness();
  await h.emit(...pause());
  const ada = await subscribed(h, "ada"); // hides
  const cy = await subscribed(h, "cy"); // seeks
  ada.take();
  cy.take();

  await h.emit("HiderTeamAssigned", { teamId: TEAM_B });

  const adaFrames = ada.take();
  assertEquals(types(adaFrames), ["rebind", "evs"]);
  assertEquals(adaFrames[0], {
    t: "rebind",
    game: GAME,
    stream: "seeker_side",
    seq: 0,
    view: "seeker_side",
  });
  // The new stream starts from 1, and the assignment is in it once.
  assertEquals(
    items(adaFrames, "seeker_side").map((i) => [i.seq, i.type]),
    [[1, "GamePaused"], [2, "HiderTeamAssigned"]],
  );
  assertEquals(cy.take()[0]?.t, "rebind");

  // From now on ada gets seeker events only.
  await h.emit(...hiderOnly());
  assertEquals(ada.take(), []);
  await h.emit(...pause());
  assertEquals(ada.take().map((f) => f.t), ["ev"]);
  await h.stop();
});

Deno.test("a socket that reconnects after a role change is rebound from 0", async () => {
  const h = await harness();
  await h.emit(...pause());
  await h.emit("HiderTeamAssigned", { teamId: TEAM_B });
  // ada last followed the hider stream at seq 7.
  const ada = await h.connect("ada");
  await ada.say(sub(GAME, [{ stream: "hider_team", seq: 7 }]));
  const frames = ada.take();
  assertEquals(types(frames), ["subOk", "rebind", "evs"]);
  assertEquals(items(frames, "seeker_side").map((i) => i.seq), [1, 2]);
  await h.stop();
});

Deno.test("leaving the game ends the subscription", async () => {
  const h = await harness();
  const cy = await subscribed(h, "cy");
  cy.take();
  await h.emit("MemberLeft", SAMPLES.MemberLeft); // cy
  assertEquals(cy.take(), [{ t: "subEnd", game: GAME, reason: "left" }]);
  await h.emit(...pause());
  assertEquals(cy.take(), []);
  await h.stop();
});

Deno.test("unsub ends delivery and a new sub replaces the old one", async () => {
  const h = await harness();
  const cy = await subscribed(h, "cy");
  cy.take();
  await cy.say(sub());
  cy.take();
  await h.emit(...pause());
  // One subscription, so one frame.
  assertEquals(cy.take().length, 1);
  await cy.say({ t: "unsub", id: 5, game: GAME });
  assertEquals(cy.take(), [{ t: "ack", id: 5 }]);
  await h.emit(...pause());
  assertEquals(cy.take(), []);
  await h.stop();
});

// -- heartbeats ---------------------------------------------------------------------

Deno.test("the server pings every 20 s with its time, and drops a client that never answers", async () => {
  const h = await harness();
  const cy = await h.connect("cy");
  await h.sim.advance(seconds(19));
  assertEquals(cy.take(), []);
  await h.sim.advance(seconds(1));
  assertEquals(cy.take(), [{
    t: "ping",
    serverNow: "2026-12-23T10:00:20.000Z",
  }]);
  await cy.say({ t: "pong" });
  await h.sim.advance(seconds(20));
  assertEquals(types(cy.take()), ["ping"]);
  // Two pings with no sign of life, then the third tick closes.
  await h.sim.advance(seconds(20));
  assertEquals(types(cy.take()), ["ping"]);
  assertEquals(cy.closedWith, null);
  await h.sim.advance(seconds(20));
  assertEquals(cy.closedWith?.code, CLOSE.heartbeat);
  assertEquals(h.gateway.connections, 0);
  await h.stop();
});

Deno.test("any frame from the client counts as being alive", async () => {
  const h = await harness();
  const cy = await h.connect("cy");
  for (let i = 0; i < 5; i++) {
    await h.sim.advance(seconds(20));
    await cy.say({ t: "state", fg: true });
  }
  assertEquals(cy.closedWith, null);
  await h.stop();
});

// -- reauth -------------------------------------------------------------------------

Deno.test("reauth is asked before the token expires, and a refreshed token keeps the socket", async () => {
  const h = await harness();
  h.verifier.add("cy", { expiresAt: T0plus(120) }, "tok-short");
  h.verifier.add("cy", { expiresAt: T0plus(3600) }, "tok-long");
  const socket = h.open();
  await socket.say({
    t: "hello",
    id: 1,
    proto: 2,
    client: "t",
    token: "tok-short",
  });
  socket.take();
  await elapse(h, socket, 50);
  assertEquals(types(socket.take()).includes("reauth"), false);
  await elapse(h, socket, 10);
  assert(types(socket.take()).includes("reauth"));
  await socket.say({ t: "auth", token: "tok-long" });
  await elapse(h, socket, 100);
  assertEquals(socket.closedWith, null);
  await h.stop();
});

Deno.test("an expired token closes the socket with 4401", async () => {
  const h = await harness();
  h.verifier.add("cy", { expiresAt: T0plus(90) }, "tok-short");
  const socket = h.open();
  await socket.say({
    t: "hello",
    id: 1,
    proto: 2,
    client: "t",
    token: "tok-short",
  });
  await elapse(h, socket, 80);
  assertEquals(socket.closedWith, null);
  await h.sim.advance(seconds(10));
  assertEquals(socket.closedWith?.code, CLOSE.unauthenticated);
  await h.stop();
});

Deno.test("auth with a bad token or another session's token closes the socket", async () => {
  const h = await harness();
  const bad = await h.connect("cy");
  await bad.say({ t: "auth", token: "tok-nobody" });
  assertEquals(bad.closedWith?.code, CLOSE.unauthenticated);
  const other = await h.connect("cy");
  await other.say({ t: "auth", token: "tok-di" });
  assertEquals(other.closedWith?.code, CLOSE.forbidden);
  await h.stop();
});

Deno.test("revoking a session or a user closes their sockets with 4403", async () => {
  const h = await harness();
  const cy = await h.connect("cy");
  const cy2 = await h.connect("cy");
  const di = await h.connect("di");
  h.gateway.revokeSession("ses_cy");
  assertEquals(cy.closedWith?.code, CLOSE.forbidden);
  assertEquals(cy2.closedWith?.code, CLOSE.forbidden);
  assertEquals(di.closedWith, null);
  h.gateway.revokeUser("usr_di");
  assertEquals(di.closedWith?.code, CLOSE.forbidden);
  await h.stop();
});

Deno.test("a frame for an account reaches that account's sockets only, whatever game they follow", async () => {
  const h = await harness();
  const cy = await subscribed(h, "cy");
  const cyOther = await h.connect("cy");
  const di = await subscribed(h, "di");
  const unauthenticated = h.open();
  cy.take();
  cyOther.take();
  di.take();
  const frame: ServerFrame = {
    t: "mapBuild",
    mapId: "map_1",
    buildId: "mbd_1",
    seq: 3,
    at: "2026-12-22T18:11:00.123Z",
    event: { type: "step.started", step: "clip", index: 3, count: 8 },
  };
  h.gateway.publishToUser("usr_cy", frame);
  assertEquals(cy.take(), [frame]);
  assertEquals(cyOther.take(), [frame]);
  assertEquals(di.take(), []);
  assertEquals(unauthenticated.take(), []);
  await h.stop();
});

// -- drain and backpressure -----------------------------------------------------------

Deno.test("drain tells every socket, including ones that connect later", async () => {
  const h = await harness();
  const early = await h.connect("cy");
  const beforeHello = h.open();
  h.gateway.drain({
    expectedDowntime: seconds(45),
    reconnectAfter: seconds(2),
  });
  const frame: ServerFrame = {
    t: "drain",
    expectedDowntime: "PT45S",
    reconnectAfter: "PT2S",
  };
  assertEquals(early.take(), [frame]);
  assertEquals(early.closedWith, null);
  const late = h.open();
  await late.say({
    t: "hello",
    id: 1,
    proto: 2,
    client: "t",
    token: "tok-di",
  });
  assertEquals(types(late.take()), ["welcome", "drain"]);
  await beforeHello.say({
    t: "hello",
    id: 1,
    proto: 2,
    client: "t",
    token: "tok-bo",
  });
  assertEquals(types(beforeHello.take()), ["welcome", "drain"]);
  await h.stop();
});

Deno.test("a socket that cannot keep up is closed with 4008 and can resume", async () => {
  const h = await harness();
  const cy = await subscribed(h, "cy");
  cy.take();
  cy.bufferedAmount = 2_000_000;
  await h.emit(...pause());
  assertEquals(cy.closedWith?.code, CLOSE.backpressure);
  // Resuming from its cursor gets the event it missed.
  const again = await h.connect("cy");
  await again.say(sub(GAME, [{ stream: "seeker_side", seq: 0 }]));
  assertEquals(items(again.take(), "seeker_side").map((i) => i.seq), [1]);
  await h.stop();
});

// -- locations ------------------------------------------------------------------------

const fix = {
  at: "2026-12-23T10:00:00.000Z",
  lat: 47.5,
  lng: 8.5,
  acc: 5,
  src: "fg",
};
const batch = (id?: number, game = GAME) => ({
  t: "loc",
  ...(id === undefined ? {} : { id }),
  game,
  batchSeq: 1,
  fixes: [fix],
});

Deno.test("uplink batches go to the ingest with the server-resolved membership", async () => {
  const h = await harness();
  const cy = await h.connect("cy");
  await cy.say(batch(3));
  assertEquals(cy.take(), [{ t: "ack", id: 3 }]);
  assertEquals(h.ingested.length, 1);
  assertEquals(h.ingested[0]?.membership, "cy");
  assertEquals(h.ingested[0]?.userId, "usr_cy");
  assertEquals(h.ingested[0]?.batch.fixes.length, 1);
  await h.stop();
});

Deno.test("uplink from spectators, strangers and over-long batches is refused", async () => {
  const h = await harness();
  const eve = await h.connect("eve");
  await eve.say(batch(1));
  assertEquals(eve.take(), [{ t: "err", id: 1, code: "auth.forbidden" }]);
  const cy = await h.connect("cy");
  await cy.say(batch(2, "gam_nope"));
  assertEquals(cy.take(), [{ t: "err", id: 2, code: "auth.forbidden" }]);
  // 121 fixes violate the schema: a bad frame.
  const long = await h.connect("cy");
  await long.say({ ...batch(3), fixes: Array(121).fill(fix) });
  assertEquals(long.closedWith?.code, CLOSE.badFrame);
  assertEquals(h.ingested, []);
  await h.stop();
});

Deno.test("without an ingest, uplink is unavailable", async () => {
  const h = await harness({ locations: undefined });
  const cy = await h.connect("cy");
  await cy.say(batch(1));
  assertEquals(cy.take(), [{ t: "err", id: 1, code: "server.unavailable" }]);
  await h.stop();
});

const item = (subject: string, n: number, at = "2026-12-23T10:00:00.000Z") => ({
  subject,
  at,
  lat: 47 + n / 1000,
  lng: 8,
  acc: 5,
});

Deno.test("locs frames go only to the listed views, latest wins, once a second", async () => {
  const h = await harness();
  const cy = await subscribed(h, "cy");
  const ada = await subscribed(h, "ada");
  const eve = await subscribed(h, "eve");
  for (const s of [cy, ada, eve]) s.take();

  h.gateway.publishLocations(GAME, {
    seeker_side: [item("cy", 1), item("di", 1)],
    hider_team: [item("ada", 1)],
  });
  const first = cy.take();
  assertEquals(first.length, 1);
  assert(first[0]?.t === "locs");
  assertEquals(first[0].items.map((i) => i.subject), ["cy", "di"]);
  assertEquals(ada.take().map((f) => f.t === "locs" && f.items[0]?.subject), [
    "ada",
  ]);
  // The spectator view was not listed.
  assertEquals(eve.take(), []);

  // Inside the second: held, and only the latest per subject goes out.
  await h.sim.advance(milliseconds(400));
  h.gateway.publishLocations(GAME, { seeker_side: [item("cy", 2)] });
  h.gateway.publishLocations(GAME, { seeker_side: [item("cy", 3)] });
  assertEquals(cy.take(), []);
  await h.sim.advance(milliseconds(600));
  const second = cy.take();
  assertEquals(second.length, 1);
  assert(second[0]?.t === "locs");
  assertEquals(second[0].items.map((i) => i.lat), [47.003]);
  await h.stop();
});

Deno.test("an older position does not replace a newer one", async () => {
  const h = await harness();
  const cy = await subscribed(h, "cy");
  cy.take();
  h.gateway.publishLocations(GAME, { seeker_side: [item("di", 1)] });
  cy.take();
  h.gateway.publishLocations(GAME, {
    seeker_side: [
      item("di", 2, "2026-12-23T10:00:05.000Z"),
      item("di", 3, "2026-12-23T10:00:01.000Z"),
    ],
  });
  await h.sim.advance(seconds(1));
  const [frame] = cy.take();
  assert(frame?.t === "locs");
  assertEquals(frame.items[0]?.lat, 47.002);
  await h.stop();
});

Deno.test("low-bandwidth mode sends locs at most every 15 s", async () => {
  const h = await harness();
  const cy = await subscribed(h, "cy");
  await cy.say({ t: "state", fg: true, low: true });
  cy.take();
  h.gateway.publishLocations(GAME, { seeker_side: [item("di", 1)] });
  assertEquals(types(cy.take()), ["locs"]);
  h.gateway.publishLocations(GAME, { seeker_side: [item("di", 2)] });
  await h.sim.advance(seconds(14));
  assertEquals(cy.take().filter((f) => f.t === "locs"), []);
  await h.sim.advance(seconds(1));
  assertEquals(cy.take().filter((f) => f.t === "locs").length, 1);
  await h.stop();
});

Deno.test("under backpressure positions are dropped, not queued", async () => {
  const h = await harness();
  const cy = await subscribed(h, "cy");
  cy.take();
  cy.bufferedAmount = 1_500_000;
  h.gateway.publishLocations(GAME, { seeker_side: [item("di", 1)] });
  assertEquals(cy.take(), []);
  assertEquals(cy.closedWith, null);
  cy.bufferedAmount = 0;
  await h.sim.advance(seconds(5));
  // The dropped one is gone: nothing arrives until a new position does.
  assertEquals(cy.take().filter((f) => f.t === "locs"), []);
  await h.stop();
});

Deno.test("locs do not reach a socket that is not subscribed to the game", async () => {
  const h = await harness();
  const cy = await h.connect("cy");
  h.gateway.publishLocations(GAME, { seeker_side: [item("di", 1)] });
  assertEquals(cy.take(), []);
  assertNotEquals(h.gateway.connections, 0);
  await settle();
  await h.stop();
});

// -- the game to socket index ----------------------------------------------------------

const fanOut = (h: Harness) =>
  h.gateway.publishLocations(GAME, { seeker_side: [item("di", 1)] });
const gotLocs = (socket: FakeSocket) =>
  socket.take().filter((f) => f.t === "locs").length;

Deno.test("index: a socket is indexed when it subscribes, not when it connects", async () => {
  const h = await harness();
  const cy = await h.connect("cy");
  assertEquals(h.gateway.subscribers(GAME), 0);
  assertEquals(h.gateway.subscribedGames, 0);
  fanOut(h);
  assertEquals(gotLocs(cy), 0);

  await cy.say(sub());
  cy.take();
  assertEquals(h.gateway.subscribers(GAME), 1);
  assertEquals(h.gateway.subscribedGames, 1);
  fanOut(h);
  assertEquals(gotLocs(cy), 1);

  // Subscribing again replaces the subscription and does not add a second entry.
  await cy.say(sub());
  cy.take();
  assertEquals(h.gateway.subscribers(GAME), 1);
  await h.sim.advance(seconds(2));
  fanOut(h);
  assertEquals(gotLocs(cy), 1);

  const di = await subscribed(h, "di");
  assertEquals(h.gateway.subscribers(GAME), 2);
  di.take();
  await h.stop();
});

Deno.test("index: a refused subscription is not indexed", async () => {
  const h = await harness();
  h.verifier.add("zed");
  const zed = await h.connect("zed");
  await zed.say(sub());
  assertEquals(types(zed.take()), ["err"]);
  assertEquals(h.gateway.subscribers(GAME), 0);
  assertEquals(h.gateway.subscribedGames, 0);
  fanOut(h);
  assertEquals(zed.take(), []);
  await h.stop();
});

Deno.test("index: unsubscribing removes the socket and keeps the others", async () => {
  const h = await harness();
  const cy = await subscribed(h, "cy");
  const di = await subscribed(h, "di");
  cy.take();
  di.take();
  await cy.say({ t: "unsub", id: 9, game: GAME });
  cy.take();
  assertEquals(h.gateway.subscribers(GAME), 1);
  fanOut(h);
  assertEquals(gotLocs(cy), 0);
  assertEquals(gotLocs(di), 1);

  await di.say({ t: "unsub", id: 9, game: GAME });
  assertEquals(h.gateway.subscribers(GAME), 0);
  assertEquals(h.gateway.subscribedGames, 0);
  // Unsubscribing from a game it does not follow changes nothing.
  await di.say({ t: "unsub", id: 10, game: GAME });
  assertEquals(h.gateway.subscribedGames, 0);
  await h.stop();
});

Deno.test("index: a disconnect, a close, a revoke and a shutdown remove the socket", async () => {
  const h = await harness();
  const cy = await subscribed(h, "cy");
  const di = await subscribed(h, "di");
  const bo = await subscribed(h, "bo");
  const ada = await subscribed(h, "ada");
  for (const s of [cy, di, bo, ada]) s.take();
  assertEquals(h.gateway.subscribers(GAME), 4);

  cy.handle!.closed();
  assertEquals(h.gateway.subscribers(GAME), 3);
  h.gateway.revokeSession("ses_di");
  assertEquals(h.gateway.subscribers(GAME), 2);
  // A second report of the same close does nothing.
  cy.handle!.closed();
  assertEquals(h.gateway.subscribers(GAME), 2);
  // The survivors still get positions.
  h.gateway.publishLocations(GAME, {
    seeker_side: [item("di", 1)],
    hider_team: [item("ada", 1)],
  });
  assertEquals(gotLocs(bo), 1);
  assertEquals(gotLocs(ada), 1);
  assertEquals(gotLocs(cy) + gotLocs(di), 0);

  h.gateway.shutdown();
  assertEquals(h.gateway.subscribers(GAME), 0);
  assertEquals(h.gateway.subscribedGames, 0);
  await h.stop();
});

Deno.test("index: a socket that closes while its subscription is being made is not indexed", async () => {
  const h = await harness();
  const cy = await h.connect("cy");
  cy.handle!.message(JSON.stringify(sub()));
  cy.handle!.closed();
  await settle();
  assertEquals(h.gateway.subscribers(GAME), 0);
  assertEquals(h.gateway.subscribedGames, 0);
  await h.stop();
});

Deno.test("index: a member who left is dropped, the others stay", async () => {
  const h = await harness();
  const cy = await subscribed(h, "cy");
  const di = await subscribed(h, "di");
  cy.take();
  di.take();
  await h.emit("MemberLeft", SAMPLES.MemberLeft); // cy
  assertEquals(cy.take().map((f) => f.t), ["subEnd"]);
  assertEquals(h.gateway.subscribers(GAME), 1);
  fanOut(h);
  assertEquals(gotLocs(cy), 0);
  assertEquals(gotLocs(di), 1);
  await h.stop();
});

Deno.test("index: when the game ends the sockets stay served until they close, then the game is gone", async () => {
  const h = await harness();
  const cy = await subscribed(h, "cy");
  const di = await subscribed(h, "di");
  cy.take();
  di.take();
  await h.emit("GameEnded", SAMPLES.GameEnded);
  // Both still get the end of the game on their streams.
  assert(cy.take().some((f) => f.t === "ev"));
  assertEquals(h.gateway.subscribers(GAME), 2);
  // Whoever publishes after the end (the location service stops by itself)
  // reaches the same sockets as before.
  fanOut(h);
  assertEquals(gotLocs(cy), 1);

  // The clear that follows a change of audience reaches them too.
  await h.sim.advance(milliseconds(300));
  h.gateway.publishLocations(GAME, { seeker_side: [item("di", 2)] });
  h.gateway.clearLocations(GAME);
  await h.sim.advance(seconds(2));
  assertEquals(gotLocs(cy), 0);

  cy.handle!.closed();
  assertEquals(h.gateway.subscribers(GAME), 1);
  di.handle!.closed();
  assertEquals(h.gateway.subscribers(GAME), 0);
  assertEquals(h.gateway.subscribedGames, 0);
  fanOut(h);
  h.gateway.clearLocations(GAME);
  await h.stop();
});

Deno.test("index: a socket that is closed by backpressure while positions go out leaves the index", async () => {
  const h = await harness();
  const cy = await subscribed(h, "cy");
  const di = await subscribed(h, "di");
  cy.take();
  di.take();
  cy.bufferedAmount = 2_000_000;
  fanOut(h);
  assertEquals(cy.closedWith, null);
  // An event frame that does not fit closes the socket.
  await h.emit(...pause());
  assertEquals(cy.closedWith?.code, CLOSE.backpressure);
  assertEquals(h.gateway.subscribers(GAME), 1);
  fanOut(h);
  assertEquals(gotLocs(di), 1);
  await h.stop();
});

/** Moves time forward in 10 s steps, answering like a live client. */
async function elapse(
  h: Harness,
  socket: FakeSocket,
  total: number,
): Promise<void> {
  for (let done = 0; done < total; done += 10) {
    await h.sim.advance(seconds(Math.min(10, total - done)));
    await socket.say({ t: "pong" });
  }
}

function T0plus(secondsAfter: number): Temporal.Instant {
  return Temporal.Instant.from("2026-12-23T10:00:00Z").add({
    seconds: secondsAfter,
  });
}
