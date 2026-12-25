import { assert, assertEquals, assertRejects } from "@std/assert";
import type {
  GameConfig,
  GameIntent,
  MembershipId,
  TeamId,
} from "@jetlag/rules";
import { minutes } from "@jetlag/time";
import { instantToDb } from "../db/time.ts";
import { Logger } from "../log.ts";
import { MediaStore, type NewMedia } from "../media/store.ts";
import type { GameActorError } from "./actor.ts";
import { encodeJson } from "./codec.ts";
import { gameDefinition } from "./definition.ts";
import { GameRuntime } from "./runtime.ts";
import { SimTime } from "./time-source.ts";
import {
  gameEventTypes,
  openTestStorage,
  quizDefinition,
  type QuizIntent,
} from "./testing.ts";

const ZONE = "Europe/Zurich";
const at = (s: string) => Temporal.Instant.from(s);
const zoned = (s: string) => at(s).toZonedDateTimeISO(ZONE);
const T0 = at("2026-12-23T10:00:00Z");

const A = "A" as TeamId;
const B = "B" as TeamId;
const mid = (s: string) => s as MembershipId;
const HOST = mid("host");

const config: GameConfig = {
  roster: {
    teams: [A, B],
    members: [
      { id: HOST, teamId: A, role: "player", isHost: true },
      { id: mid("a2"), teamId: A, role: "player", isHost: false },
      { id: mid("b1"), teamId: B, role: "player", isHost: false },
      { id: mid("spec"), teamId: null, role: "spectator", isHost: false },
    ],
  },
  timeZone: ZONE,
  schedule: [
    {
      index: 1,
      startsAt: zoned("2026-12-23T10:00:00Z"),
      endsAt: zoned("2026-12-23T18:00:00Z"),
    },
    {
      index: 2,
      startsAt: zoned("2026-12-24T09:00:00Z"),
      endsAt: zoned("2026-12-24T17:00:00Z"),
    },
  ],
  hardOutAt: zoned("2026-12-24T12:00:00Z"),
  hardOutRunPolicy: "score_as_found",
};

const start: GameIntent = {
  type: "StartGame",
  payload: { hidingOrder: [A, B], rngSeedCommitment: "abc" },
  intentId: "start-1",
};

function tempDir(): string {
  return Deno.makeTempDirSync({ prefix: "jetlag-game-" });
}

/** A runtime on `dir` at sim time `now`, as one process lifetime. */
function boot(dir: string, now: Temporal.Instant, snapshotInterval?: number) {
  const storage = openTestStorage(dir, ["gam_1"]);
  const sim = new SimTime(now);
  const lines: string[] = [];
  const logger = new Logger({
    clock: sim.clock,
    sink: (line) => lines.push(line),
  });
  const runtime = new GameRuntime({
    storage,
    clock: sim.clock,
    scheduler: sim.scheduler,
    logger,
    definition: gameDefinition(() => config),
    ...(snapshotInterval === undefined ? {} : { snapshotInterval }),
  });
  return { storage, sim, runtime, lines };
}

const deadlinesOf = (
  actor: { deadlines(): { at: Temporal.Instant; kind: string }[] },
) => actor.deadlines().map((d) => `${d.kind}@${instantToDb(d.at)}`);

for (const snapshotInterval of [undefined, 2]) {
  const label = snapshotInterval === undefined
    ? "replay from the log"
    : `snapshot every ${snapshotInterval} events`;

  Deno.test(`kill and restart resumes with identical timers (${label})`, async () => {
    const dir = tempDir();
    try {
      // First life: start the game, run into the rest after day 1.
      const first = boot(dir, T0, snapshotInterval);
      await first.runtime.start();
      const actor = (await first.runtime.actor("gam_1"))!;
      const started = await actor.submit({
        intent: start,
        userId: "usr_host",
        actor: HOST,
      });
      assertEquals(started.ok, true);
      const beforeStateDeadlines = deadlinesOf(actor);
      assertEquals(beforeStateDeadlines, [
        "game_day_end@2026-12-23T18:00:00.000Z",
        "hard_out@2026-12-24T12:00:00.000Z",
      ]);
      await first.sim.advance(minutes(8 * 60 + 1));
      assertEquals(deadlinesOf(actor), [
        "game_day_start_check@2026-12-24T09:00:00.000Z",
        "hard_out@2026-12-24T12:00:00.000Z",
      ]);
      const stateBefore = JSON.stringify(encodeJson(actor.state));
      const typesBefore = gameEventTypes(first.storage.main, "gam_1");
      assertEquals(typesBefore.slice(0, 2), ["GameStarted", "GameDayEnded"]);
      const lastSeq = actor.lastSeq;
      if (snapshotInterval !== undefined) {
        const snapshots = first.storage.main.prepare(
          "SELECT COUNT(*) AS n FROM game_snapshots",
        ).get() as { n: number };
        assert(snapshots.n > 0);
      }
      // Kill: no stop(), the process just goes away.
      first.storage.close();

      // Second life, a few seconds later.
      const second = boot(
        dir,
        first.sim.clock.now().add({ seconds: 3 }),
        snapshotInterval,
      );
      const report = await second.runtime.start();
      assertEquals(report.games, 1);
      const loaded = second.lines.map((l) => JSON.parse(l)).find((l) =>
        l.event === "game.loaded"
      );
      assertEquals(loaded.snapshotSeq > 0, snapshotInterval !== undefined);
      const resumed = second.runtime.loaded.get("gam_1")!;
      assertEquals(deadlinesOf(resumed), [
        "game_day_start_check@2026-12-24T09:00:00.000Z",
        "hard_out@2026-12-24T12:00:00.000Z",
      ]);
      assertEquals(JSON.stringify(encodeJson(resumed.state)), stateBefore);
      assertEquals(resumed.lastSeq, lastSeq);
      // Nothing was fired or written by the boot.
      assertEquals(gameEventTypes(second.storage.main, "gam_1"), typesBefore);

      // The resumed game keeps going with its timers.
      await second.sim.advanceTo(at("2026-12-24T09:00:00Z"));
      assertEquals(
        gameEventTypes(second.storage.main, "gam_1").at(-1),
        "GameDayStartCheckOpened",
      );
      // Stream numbers continue where the first life stopped, with no gaps.
      const seqs = (second.storage.main.prepare(
        "SELECT seq FROM game_stream_events WHERE viewer_class = 'hider_team' ORDER BY seq",
      ).all() as { seq: number }[]).map((r) => r.seq);
      assertEquals(seqs, seqs.map((_, i) => i + 1));
      assert(seqs.length >= 3);
      await second.runtime.stop();
      second.storage.close();
    } finally {
      Deno.removeSync(dir, { recursive: true });
    }
  });
}

Deno.test("overdue timers fire on boot with their scheduled time", async () => {
  const dir = tempDir();
  try {
    const first = boot(dir, T0);
    await first.runtime.start();
    const actor = (await first.runtime.actor("gam_1"))!;
    await actor.submit({ intent: start, userId: "usr_host", actor: HOST });
    first.storage.close();

    // Down until after the hard-out. Day 1 ended at 18:00, rest, hard-out 12:00.
    const second = boot(dir, at("2026-12-24T14:00:00Z"));
    await second.runtime.start();
    const types = gameEventTypes(second.storage.main, "gam_1");
    assertEquals(types.slice(0, 2), ["GameStarted", "GameDayEnded"]);
    assertEquals(types.slice(-2), ["HardOutReached", "GameEnded"]);
    const rows = second.storage.main.prepare(
      "SELECT type, at FROM game_events WHERE game_id = 'gam_1' AND type IN ('GameDayEnded', 'HardOutReached') ORDER BY seq",
    ).all() as { type: string; at: string }[];
    assertEquals(rows, [
      { type: "GameDayEnded", at: "2026-12-23T18:00:00.000Z" },
      { type: "HardOutReached", at: "2026-12-24T12:00:00.000Z" },
    ]);
    // The game is over: no timer left, ended_at set, not loaded on the next boot.
    const ended = second.storage.main.prepare(
      "SELECT ended_at FROM games WHERE id = 'gam_1'",
    ).get() as { ended_at: string };
    assertEquals(ended.ended_at, "2026-12-24T12:00:00.000Z");
    assertEquals(second.runtime.loaded.get("gam_1")!.deadlines(), []);
    await second.runtime.stop();
    second.storage.close();

    const third = boot(dir, at("2026-12-24T15:00:00Z"));
    assertEquals((await third.runtime.start()).games, 0);
    await third.runtime.stop();
    third.storage.close();
  } finally {
    Deno.removeSync(dir, { recursive: true });
  }
});

function newMedia(id: string, gameId: string | null, at: Temporal.Instant) {
  return {
    id,
    ownerUserId: "usr_owner_gam_1",
    gameId,
    purpose: "chat",
    declaredSha256: "a".repeat(64),
    declaredThumbSha256: null,
    mime: "image/jpeg",
    bytes: 100,
    bucketKey: `quarantine/${id}`,
    multipartUploadId: null,
    partSize: null,
    createdAt: at,
  } as NewMedia;
}

Deno.test("when a game ends its media are due 30 days later (F-04)", async () => {
  const dir = tempDir();
  try {
    const { storage, sim, runtime } = boot(dir, T0);
    const media = new MediaStore(storage.main);
    await runtime.start();
    const actor = (await runtime.actor("gam_1"))!;
    await actor.submit({ intent: start, userId: "usr_host", actor: HOST });
    media.insert(newMedia("med_game", "gam_1", T0));
    media.insert(newMedia("med_avatar", null, T0));
    // While the game runs nothing is due.
    assertEquals(media.get("med_game")!.deleteAfter, null);

    // The hard-out ends the game at 12:00 on day 2.
    await sim.advanceTo(at("2026-12-24T12:00:00Z"));
    const due = at("2026-12-24T12:00:00Z").add({ hours: 30 * 24 });
    assertEquals(media.get("med_game")!.deleteAfter?.equals(due), true);
    assertEquals(media.get("med_avatar")!.deleteAfter, null);
    assertEquals(media.dueForDeletion(due.subtract({ seconds: 1 }), 10), []);
    assertEquals(media.dueForDeletion(due, 10), ["med_game"]);

    // A file that arrives after the end gets the same deadline.
    media.insert(newMedia("med_late", "gam_1", sim.clock.now()));
    assertEquals(media.get("med_late")!.deleteAfter?.equals(due), true);
    await runtime.stop();
    storage.close();
  } finally {
    Deno.removeSync(dir, { recursive: true });
  }
});

// -- outage grace -----------------------------------------------------------

function bootQuiz(dir: string, now: Temporal.Instant) {
  const storage = openTestStorage(dir, ["gam_1"]);
  const sim = new SimTime(now);
  const runtime = new GameRuntime({
    storage,
    clock: sim.clock,
    scheduler: sim.scheduler,
    definition: quizDefinition,
  });
  return { storage, sim, runtime };
}

const ask = (
  answerBy: Temporal.Instant,
  doorBy: Temporal.Instant,
): QuizIntent => ({
  type: "Ask",
  payload: { answerBy, doorBy },
  intentId: "ask-1",
});

Deno.test("downtime extends player deadlines, not physical ones", async () => {
  const dir = tempDir();
  try {
    const first = bootQuiz(dir, T0);
    await first.runtime.start();
    const actor = (await first.runtime.actor("gam_1"))!;
    // The answer is due 30 min in, the door 20 min in.
    await actor.submit({
      intent: ask(T0.add({ minutes: 30 }), T0.add({ minutes: 20 })),
      userId: "usr_1",
      actor: "system",
    });
    await first.sim.advance(minutes(10));
    first.storage.close(); // killed 10 min in

    // Back 30 minutes later. The window is [last heartbeat, boot] = 30 min.
    const second = bootQuiz(dir, T0.add({ minutes: 40 }));
    const report = await second.runtime.start();
    assertEquals(report.outage?.total("minutes"), 30);
    const resumed = second.runtime.loaded.get("gam_1")!;

    // The door fell in the window and fired at its scheduled time. The answer
    // moved by 30 min and is still open.
    assertEquals(gameEventTypes(second.storage.main, "gam_1"), [
      "Asked",
      "OutageGranted",
      "DoorExpired",
    ]);
    assertEquals(resumed.state.log, [
      "asked",
      "grace",
      "door@2026-12-23T10:20:00Z",
    ]);
    assertEquals(deadlinesOf(resumed), ["answer@2026-12-23T11:00:00.000Z"]);

    await second.sim.advance(minutes(20));
    assertEquals(
      gameEventTypes(second.storage.main, "gam_1").at(-1),
      "AnswerExpired",
    );
    await second.runtime.stop();
    second.storage.close();
  } finally {
    Deno.removeSync(dir, { recursive: true });
  }
});

Deno.test("a clean stop is not downtime", async () => {
  const dir = tempDir();
  try {
    const first = bootQuiz(dir, T0);
    await first.runtime.start();
    const actor = (await first.runtime.actor("gam_1"))!;
    await actor.submit({
      intent: ask(T0.add({ minutes: 30 }), T0.add({ minutes: 60 })),
      userId: "usr_1",
      actor: "system",
    });
    await first.sim.advance(minutes(10));
    await first.runtime.stop(); // last heartbeat at +10 min
    first.storage.close();

    // Boot exactly at the stop time: no window.
    const second = bootQuiz(dir, T0.add({ minutes: 10 }));
    const report = await second.runtime.start();
    assertEquals(report.outage, undefined);
    assertEquals(gameEventTypes(second.storage.main, "gam_1"), ["Asked"]);
    await second.runtime.stop();
    second.storage.close();
  } finally {
    Deno.removeSync(dir, { recursive: true });
  }
});

Deno.test("stopped actors refuse messages", async () => {
  const dir = tempDir();
  try {
    const { runtime, storage } = bootQuiz(dir, T0);
    await runtime.start();
    const actor = (await runtime.actor("gam_1"))!;
    await runtime.stop();
    const error = await assertRejects(() =>
      actor.submit({
        intent: ask(T0, T0),
        userId: "usr_1",
        actor: "system",
      })
    );
    assertEquals((error as GameActorError).code, "game.actor_stopped");
    storage.close();
  } finally {
    Deno.removeSync(dir, { recursive: true });
  }
});

Deno.test("unknown games have no actor", async () => {
  const { runtime, storage } = bootQuiz(":memory:", T0);
  await runtime.start();
  assertEquals(await runtime.actor("gam_missing"), undefined);
  await runtime.stop();
  storage.close();
});
