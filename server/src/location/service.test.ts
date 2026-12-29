import { assert, assertEquals } from "@std/assert";
import type { PauseRecord } from "@jetlag/rules";
import { instantFromDb } from "../db/mod.ts";
import { Logger } from "../log.ts";
import {
  ago,
  fix,
  GAME,
  locationHarness,
  locFrames,
  subscribed,
  T0,
  upload,
} from "./testing.ts";

const sec = (n: number) => Temporal.Duration.from({ seconds: n });
const min = (n: number) => Temporal.Duration.from({ minutes: n });

const openPause = (at: Temporal.Instant): PauseRecord => ({
  id: "pause_1" as PauseRecord["id"],
  reason: "safety",
  pausedBy: "ada" as PauseRecord["pausedBy"],
  pausedAt: at,
  resumedAt: null,
  closedBy: null,
  approvals: [],
  forcedResumeBy: null,
  resumePositions: [],
});

Deno.test("a seeker's position reaches seekers, spectators and the hider team", async () => {
  const h = await locationHarness();
  const sockets = {
    ada: await subscribed(h, "ada"),
    cy: await subscribed(h, "cy"),
    di: await subscribed(h, "di"),
    eve: await subscribed(h, "eve"),
  };
  await upload(sockets.cy, [fix(ago(h, 2), 47.37, 8.54)]);
  for (const [name, socket] of Object.entries(sockets)) {
    const frames = socket.take();
    const locs = frames.filter((f) => f.t === "locs");
    assertEquals(locs.length, 1, name);
    assertEquals(
      locs[0]!.t === "locs" && locs[0]!.items.map((i) => i.subject),
      [
        "cy",
      ],
    );
  }
  await h.stop();
});

Deno.test("the hider team's position stays on the hider team", async () => {
  const h = await locationHarness();
  const ada = await subscribed(h, "ada");
  const bo = await subscribed(h, "bo");
  const cy = await subscribed(h, "cy");
  const eve = await subscribed(h, "eve");
  await upload(ada, [fix(ago(h, 2), 47.001, 8.002)]);
  assertEquals(locFrames(bo).length, 1);
  assertEquals(locFrames(ada).length, 1);
  assertEquals(locFrames(cy), []);
  assertEquals(locFrames(eve), []);
  assertEquals(cy.raw.join("").includes("47.001"), false);
  await h.stop();
});

Deno.test("Untethered Spirit swaps who sees whom", async () => {
  const h = await locationHarness();
  h.change({ run: { trackerReversed: true } });
  const ada = await subscribed(h, "ada");
  const cy = await subscribed(h, "cy");
  const eve = await subscribed(h, "eve");
  await upload(ada, [fix(ago(h, 2), 47.001, 8.002)]);
  assertEquals(locFrames(cy).length, 1);
  assertEquals(locFrames(eve).length, 1);
  locFrames(ada);
  // Seekers' positions no longer go to the hider team.
  await h.sim.advance(sec(1));
  await upload(cy, [fix(ago(h, 1), 47.2, 8.2)], 11);
  assertEquals(locFrames(eve).length, 1);
  assertEquals(locFrames(ada), []);
  await h.stop();
});

Deno.test("nothing is accepted or sent in a pause or a rest period", async () => {
  const h = await locationHarness();
  const cy = await subscribed(h, "cy");
  const ada = await subscribed(h, "ada");
  h.change({ game: { pauses: [openPause(T0.subtract({ seconds: 30 }))] } });
  await upload(cy, [fix(ago(h, 5), 47.1, 8.1)]);
  const reply = cy.take();
  assertEquals(reply.filter((f) => f.t === "ack").length, 1);
  assertEquals(locFrames(ada), []);
  await h.sim.advance(sec(3));
  assertEquals(
    h.storage.ephemeral.prepare("SELECT count(*) AS n FROM location_samples")
      .get(),
    { n: 0 },
  );

  const rest = await locationHarness();
  const cy2 = await subscribed(rest, "cy");
  rest.change({
    game: {
      dayStart: { dayIndex: 2, opened: false, confirmations: [] },
      rests: [{
        afterDay: 1,
        trigger: "scheduled",
        startedAt: T0.subtract({ seconds: 30 }),
        endedAt: null,
      }],
    },
  });
  const result = await rest.loc.ingest({
    gameId: GAME,
    userId: "usr_cy",
    membership: "cy",
    batch: {
      game: GAME,
      batchSeq: 0,
      fixes: [fix(ago(rest, 5), 47.1, 8.1)],
    },
  });
  assertEquals(result, { ok: true, accepted: 0, dropped: 1, sharing: false });
  assertEquals(locFrames(cy2), []);
  await rest.stop();
  await h.stop();
});

Deno.test("a fix queued before the pause is kept, one taken during it is not", async () => {
  const h = await locationHarness();
  const pausedAt = T0.subtract({ seconds: 40 });
  h.change({
    game: {
      pauses: [{
        ...openPause(pausedAt),
        resumedAt: T0.subtract({ seconds: 10 }),
      }],
    },
  });
  const result = await h.loc.ingest({
    gameId: GAME,
    userId: "usr_cy",
    membership: "cy",
    batch: {
      game: GAME,
      batchSeq: 0,
      fixes: [
        fix(ago(h, 50), 47.1, 8.1),
        fix(ago(h, 20), 47.2, 8.2),
        fix(ago(h, 5), 47.3, 8.3),
      ],
    },
  });
  assertEquals(result, { ok: true, accepted: 2, dropped: 1, sharing: true });
  await h.stop();
});

Deno.test("the Move window takes fixes and sends them to nobody", async () => {
  const h = await locationHarness();
  const ada = await subscribed(h, "ada");
  const cy = await subscribed(h, "cy");
  h.change({
    run: { moveWindows: [{ start: T0.subtract({ seconds: 20 }), end: null }] },
  });
  await upload(cy, [fix(ago(h, 3), 47.1, 8.1)]);
  assertEquals(locFrames(ada), []);
  assertEquals(locFrames(cy), []);
  await h.sim.advance(sec(3));
  assertEquals(
    h.storage.ephemeral.prepare("SELECT count(*) AS n FROM location_samples")
      .get(),
    { n: 1 },
  );
  // After the window, positions flow again.
  h.change({
    run: { moveWindows: [{ start: T0.subtract({ seconds: 20 }), end: T0 }] },
  });
  await h.sim.advance(sec(1));
  await upload(cy, [fix(ago(h, 1), 47.2, 8.2)], 11);
  assertEquals(locFrames(ada).length, 1);
  await h.stop();
});

Deno.test("a frame that waits for its second is dropped when a pause starts", async () => {
  const h = await locationHarness();
  const ada = await subscribed(h, "ada");
  const cy = await subscribed(h, "cy");
  await upload(cy, [fix(ago(h, 3), 47.1, 8.1)]);
  assertEquals(locFrames(ada).length, 1);
  // The second one waits for the one-per-second window.
  await upload(cy, [fix(ago(h, 2), 47.2, 8.2)], 11);
  assertEquals(locFrames(ada), []);
  h.change({ game: { pauses: [openPause(h.sim.clock.now())] } });
  await h.sim.advance(sec(2));
  assertEquals(locFrames(ada), []);
  await h.stop();
});

Deno.test("freshness: a late fix is stored, not sent as the current position", async () => {
  const h = await locationHarness();
  const ada = await subscribed(h, "ada");
  const cy = await subscribed(h, "cy");
  await upload(cy, [
    fix(ago(h, 600), 47.1, 8.1),
    fix(ago(h, 590), 47.2, 8.2),
  ]);
  assertEquals(locFrames(ada), []);
  await h.sim.advance(sec(3));
  assertEquals(
    h.storage.ephemeral.prepare("SELECT count(*) AS n FROM location_samples")
      .get(),
    { n: 2 },
  );
  // A fresh one goes out.
  await upload(cy, [fix(ago(h, 59), 47.3, 8.3)], 11);
  assertEquals(locFrames(ada).length, 1);
  await h.stop();
});

Deno.test("fixes that cannot be right are dropped", async () => {
  const h = await locationHarness();
  const result = await h.loc.ingest({
    gameId: GAME,
    userId: "usr_cy",
    membership: "cy",
    batch: {
      game: GAME,
      batchSeq: 0,
      fixes: [
        // Worse than 200 m: ignored.
        fix(ago(h, 5), 47.1, 8.1, { acc: 200.5 }),
        // 31 s ahead of the server clock.
        fix(ago(h, -31), 47.2, 8.2),
        // Before the run began.
        fix(ago(h, 7200), 47.3, 8.3),
        // Fine, and 150 m is still shown (the 50 m limit is for answers).
        fix(ago(h, 4), 47.4, 8.4, { acc: 150 }),
        // The same capture time twice keeps one.
        fix(ago(h, 3), 47.5, 8.5),
        fix(ago(h, 3), 47.5, 8.5),
      ],
    },
  });
  assertEquals(result, { ok: true, accepted: 2, dropped: 4, sharing: true });
  await h.stop();
});

Deno.test("samples are written in one batch every two seconds, quantized, once", async () => {
  const h = await locationHarness();
  const count = () =>
    (h.storage.ephemeral.prepare("SELECT count(*) AS n FROM location_samples")
      .get() as { n: number }).n;
  const at = ago(h, 5);
  await h.loc.ingest({
    gameId: GAME,
    userId: "usr_cy",
    membership: "cy",
    batch: {
      game: GAME,
      batchSeq: 0,
      fixes: [fix(at, 47.123456789, 8.987654321)],
    },
  });
  assertEquals(count(), 0);
  await h.sim.advance(sec(1));
  assertEquals(count(), 0);
  await h.sim.advance(sec(1));
  assertEquals(count(), 1);
  const stored = h.loc.store.latest(GAME, "usr_cy")!;
  assertEquals([stored.lat, stored.lng], [47.1234568, 8.9876543]);
  assertEquals(stored.receivedAt.toString(), T0.toString());
  // The same upload again (a retry) changes nothing.
  await h.loc.ingest({
    gameId: GAME,
    userId: "usr_cy",
    membership: "cy",
    batch: {
      game: GAME,
      batchSeq: 0,
      fixes: [fix(at, 47.123456789, 8.987654321)],
    },
  });
  await h.sim.advance(sec(2));
  assertEquals(count(), 1);
  await h.stop();
});

Deno.test("only players of the game may upload", async () => {
  const h = await locationHarness();
  const eve = await subscribed(h, "eve");
  await upload(eve, [fix(ago(h, 2), 47.1, 8.1)]);
  const err = eve.take().find((f) => f.t === "err");
  assertEquals(err?.t === "err" && err.code, "auth.forbidden");
  const left = await h.loc.ingest({
    gameId: GAME,
    userId: "usr_zed",
    membership: "zed",
    batch: { game: GAME, batchSeq: 0, fixes: [fix(ago(h, 2), 47.1, 8.1)] },
  });
  assertEquals(left, { ok: false, code: "auth.forbidden" });
  await h.stop();
});

Deno.test("usableFix applies the rules' age and accuracy limits, both inclusive", async () => {
  const h = await locationHarness();
  const send = (at: string, acc: number) =>
    h.loc.ingest({
      gameId: GAME,
      userId: "usr_cy",
      membership: "cy",
      batch: { game: GAME, batchSeq: 0, fixes: [fix(at, 47.1, 8.1, { acc })] },
    });
  await send(ago(h, 0), 50);
  const now = h.sim.clock.now();
  assert(h.loc.usableFix(GAME, "usr_cy", now.add(sec(60))) !== undefined);
  assertEquals(
    h.loc.usableFix(GAME, "usr_cy", now.add({ seconds: 60, milliseconds: 1 })),
    undefined,
  );
  await send(ago(h, -1), 50.5);
  // The newer fix is too inaccurate: nothing is usable.
  assertEquals(h.loc.usableFix(GAME, "usr_cy", now.add(sec(1))), undefined);
  await h.stop();
});

// -- gap detection ---------------------------------------------------------

/** An upload without a socket: the heartbeat would close one over minutes of sim time. */
const alive = (h: Awaited<ReturnType<typeof locationHarness>>, name: string) =>
  h.loc.ingest({
    gameId: GAME,
    userId: `usr_${name}`,
    membership: name,
    batch: { game: GAME, batchSeq: 0, fixes: [fix(ago(h, 1), 47.1, 8.1)] },
  });

Deno.test("a player who goes silent gets one push after five minutes, then every fifteen", async () => {
  const h = await locationHarness();
  await alive(h, "cy");
  await h.sim.advance(min(4));
  await alive(h, "cy");
  await h.sim.advance(min(4));
  // Everyone but cy has been silent for 8 min: ada, bo and di are told.
  assertEquals(h.notified.map((n) => n.membership).sort(), ["ada", "bo", "di"]);
  h.notified.length = 0;
  await h.sim.advance(min(1));
  // cy has now been quiet for 5 min.
  assertEquals(h.notified.map((n) => n.membership), ["cy"]);
  const sent = h.notified[0]!;
  assertEquals(sent.notification.id, "tracker_stale");
  assertEquals(sent.notification.level, "pushTimeSensitive");
  assertEquals(sent.notification.args, { side: "seeker_side" });
  h.notified.length = 0;
  // The first pushes went out at 5 min, so the next ones come at 20 min.
  await h.sim.advance(min(10));
  assertEquals(h.notified, []);
  await h.sim.advance(min(2));
  assertEquals(h.notified.map((n) => n.membership).sort(), ["ada", "bo", "di"]);
  await h.stop();
});

Deno.test("silence is only counted while the game is sharing", async () => {
  const h = await locationHarness();
  await h.loc.watch(GAME);
  await h.sim.advance(min(3));
  h.change({ game: { pauses: [openPause(h.sim.clock.now())] } });
  await h.sim.advance(min(30));
  assertEquals(h.notified, []);
  // On resume everyone starts a new five minutes.
  h.change({
    game: {
      pauses: [{
        ...openPause(T0.add(min(3))),
        resumedAt: h.sim.clock.now(),
      }],
    },
  });
  await h.sim.advance(min(4));
  assertEquals(h.notified, []);
  await h.sim.advance(min(2));
  assertEquals(h.notified.length, 4);
  await h.stop();
});

Deno.test("a silent hider is pushed to alone", async () => {
  const h = await locationHarness();
  await h.loc.watch(GAME);
  for (let i = 0; i < 12; i++) {
    await alive(h, "cy");
    await alive(h, "di");
    await h.sim.advance(min(1));
  }
  // Only the two hiders are silent, and only they are told.
  assertEquals(h.notified.map((n) => n.membership).sort(), ["ada", "bo"]);
  for (const n of h.notified) {
    assertEquals(n.notification.args, { side: "hider_team" });
  }
  await h.stop();
});

Deno.test("a failing write keeps the samples, logs without coordinates and retries", async () => {
  const lines: string[] = [];
  const h = await locationHarness({
    logger: new Logger({
      clock: { now: () => T0 },
      sink: (l) => lines.push(l),
    }),
  });
  const db = h.storage.ephemeral;
  db.exec("ALTER TABLE location_samples RENAME TO location_samples_off");
  await h.loc.ingest({
    gameId: GAME,
    userId: "usr_cy",
    membership: "cy",
    batch: {
      game: GAME,
      batchSeq: 0,
      fixes: [fix(ago(h, 3), 41.8765432, 7.1234567)],
    },
  });
  await h.sim.advance(sec(2));
  assertEquals(lines.length, 1);
  assert(lines[0]!.includes("location.flush_failed"));
  for (const secret of ["41.8765432", "7.1234567"]) {
    assert(!lines[0]!.includes(secret));
  }
  db.exec("ALTER TABLE location_samples_off RENAME TO location_samples");
  await h.sim.advance(sec(2));
  assertEquals(h.loc.store.count(), 1);
  await h.stop();
});

Deno.test("the stored time of a sample is its capture time", async () => {
  const h = await locationHarness();
  const at = ago(h, 7);
  await h.loc.ingest({
    gameId: GAME,
    userId: "usr_cy",
    membership: "cy",
    batch: { game: GAME, batchSeq: 0, fixes: [fix(at, 47.1, 8.1)] },
  });
  h.loc.flush();
  assertEquals(
    h.loc.store.latest(GAME, "usr_cy")!.at.toString(),
    instantFromDb(at).toString(),
  );
  await h.stop();
});

const ingestOf = (
  h: Awaited<ReturnType<typeof locationHarness>>,
  fixes: ReturnType<typeof fix>[],
) =>
  h.loc.ingest({
    gameId: GAME,
    userId: "usr_cy",
    membership: "cy",
    batch: { game: GAME, batchSeq: 0, fixes },
  });

Deno.test("a made-up position is dropped unless the server allows them (production never does)", async () => {
  const h = await locationHarness();
  const out = await ingestOf(h, [fix(ago(h, 2), 47.1, 8.1, { sim: true })]);
  assert(out.ok);
  assertEquals([out.accepted, out.dropped], [0, 1]);
  h.loc.flush();
  assertEquals(h.loc.latestFix(GAME, "usr_cy"), undefined);
  await h.stop();
});

Deno.test("a server that allows them keeps a made-up position, and it wins over the phone's own for a while", async () => {
  const h = await locationHarness({ allowSimulated: true });
  const kept = await ingestOf(h, [fix(ago(h, 4), 47.1, 8.1, { sim: true })]);
  assert(kept.ok);
  assertEquals(kept.accepted, 1);
  // The phone's real position arrives next: it does not replace the made-up one.
  const real = await ingestOf(h, [fix(ago(h, 1), 52.5, 13.4)]);
  assert(real.ok);
  assertEquals([real.accepted, real.dropped], [0, 1]);
  h.loc.flush();
  assertEquals(h.loc.latestFix(GAME, "usr_cy")!.lat, 47.1);
  // Once the simulator has been quiet for a while, the real ones count again.
  await h.sim.advance(sec(30));
  const later = await ingestOf(h, [fix(ago(h, 1), 52.5, 13.4)]);
  assert(later.ok);
  assertEquals(later.accepted, 1);
  await h.stop();
});
