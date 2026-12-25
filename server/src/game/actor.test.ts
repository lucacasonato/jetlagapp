import { assert, assertEquals } from "@std/assert";
import type {
  GameConfig,
  GameIntent,
  MembershipId,
  TeamId,
} from "@jetlag/rules";
import { minutes } from "@jetlag/time";
import { instantToDb } from "../db/time.ts";
import { gameDefinition } from "./definition.ts";
import { GameRuntime } from "./runtime.ts";
import { SimTime } from "./time-source.ts";
import { openTestStorage } from "./testing.ts";
import type { Commit } from "./actor.ts";

const ZONE = "Europe/Zurich";
const at = (s: string) => Temporal.Instant.from(s);
const zoned = (s: string) => at(s).toZonedDateTimeISO(ZONE);
const T0 = at("2026-12-23T10:00:00Z");
const A = "A" as TeamId;
const B = "B" as TeamId;
const mid = (s: string) => s as MembershipId;
const [HOST, A2, B1] = [mid("host"), mid("a2"), mid("b1")];

const config: GameConfig = {
  roster: {
    teams: [A, B],
    members: [
      { id: HOST, teamId: A, role: "player", isHost: true },
      { id: A2, teamId: A, role: "player", isHost: false },
      { id: B1, teamId: B, role: "player", isHost: false },
    ],
  },
  timeZone: ZONE,
  schedule: [{
    index: 1,
    startsAt: zoned("2026-12-23T10:00:00Z"),
    endsAt: zoned("2026-12-23T18:00:00Z"),
  }],
  hardOutAt: null,
  hardOutRunPolicy: "score_as_found",
};

let counter = 0;
const intent = (
  type: GameIntent["type"],
  payload: object = {},
): GameIntent =>
  ({ type, payload, intentId: `i-${++counter}` }) as unknown as GameIntent;

async function setup() {
  const storage = openTestStorage(":memory:", ["gam_1"]);
  const sim = new SimTime(T0);
  const runtime = new GameRuntime({
    storage,
    clock: sim.clock,
    scheduler: sim.scheduler,
    definition: gameDefinition(() => config),
  });
  await runtime.start();
  const actor = (await runtime.actor("gam_1"))!;
  const commits: Commit<never>[] = [];
  actor.subscribe((c) => commits.push(c as unknown as Commit<never>));
  const startIntent = intent("StartGame", {
    hidingOrder: [A, B],
    rngSeedCommitment: "abc",
  });
  await actor.submit({ intent: startIntent, userId: "usr_host", actor: HOST });
  return { storage, sim, runtime, actor, commits };
}

Deno.test("an accepted intent is logged with receipt time, user and request id", async () => {
  const { storage, runtime, actor } = await setup();
  assertEquals(actor.lastSeq, 1);
  const row = storage.main.prepare(
    "SELECT type, at, received_at, actor_user_id, request_id FROM game_events WHERE game_id = 'gam_1'",
  ).get() as Record<string, string>;
  assertEquals(row.type, "GameStarted");
  assertEquals(row.at, "2026-12-23T10:00:00.000Z");
  assertEquals(row.received_at, "2026-12-23T10:00:00.000Z");
  assertEquals(row.actor_user_id, "usr_host");
  assert(row.request_id?.startsWith("i-"));
  await runtime.stop();
  storage.close();
});

Deno.test("a repeated intent id returns the first result and writes nothing", async () => {
  const { storage, runtime, actor } = await setup();
  const pause = intent("Pause", { reason: "safety" });
  const first = await actor.submit({
    intent: pause,
    userId: "usr_host",
    actor: HOST,
  });
  const again = await actor.submit({
    intent: pause,
    userId: "usr_host",
    actor: HOST,
  });
  assertEquals(first.ok && !first.replayed, true);
  assertEquals(again.ok && again.replayed, true);
  assertEquals(again.ok && again.seqs, first.ok && first.seqs);
  assertEquals(actor.lastSeq, 1 + (first.ok ? first.seqs.length : 0));

  // Rejections are remembered too.
  const bad = intent("ForceResume", { confirmed: false });
  const r1 = await actor.submit({
    intent: bad,
    userId: "usr_host",
    actor: HOST,
  });
  assertEquals(r1.ok, false);
  const r2 = await actor.submit({
    intent: bad,
    userId: "usr_host",
    actor: HOST,
  });
  assertEquals(r2, { ...r1, replayed: true });
  await runtime.stop();
  storage.close();
});

Deno.test("a replay carries the first receipt time", async () => {
  const { storage, runtime, actor, sim } = await setup();
  const pause = intent("Pause", { reason: "safety" });
  const request = { intent: pause, userId: "usr_host", actor: HOST } as const;
  const first = await actor.submit(request);
  await sim.advance(minutes(5));
  const again = await actor.submit(request);
  assertEquals(first.receivedAt.toString(), "2026-12-23T10:00:00Z");
  assertEquals(again.replayed, true);
  assertEquals(again.receivedAt.toString(), "2026-12-23T10:00:00Z");

  // Also for a refusal, and when the first clock reading had finer digits.
  const bad = intent("ForceResume", { confirmed: false });
  const fine = at("2026-12-23T10:06:00.123456789Z");
  const r1 = await actor.submit({ ...request, intent: bad, receivedAt: fine });
  const r2 = await actor.submit({ ...request, intent: bad });
  assertEquals(r1.ok, false);
  assertEquals(r2.replayed, true);
  assertEquals(r1.receivedAt.toString(), "2026-12-23T10:06:00.123Z");
  assertEquals(r2.receivedAt.toString(), "2026-12-23T10:06:00.123Z");
  await runtime.stop();
  storage.close();
});

Deno.test("projected events go to per-viewer streams with dense sequences", async () => {
  const { storage, runtime, actor, commits } = await setup();
  await actor.submit({
    intent: intent("Pause", { reason: "safety" }),
    userId: "usr_a2",
    actor: A2,
  });
  const rows = storage.main.prepare(
    `SELECT viewer_class, seq, source_seq, type FROM game_stream_events
     WHERE game_id = 'gam_1' ORDER BY viewer_class, seq`,
  ).all() as {
    viewer_class: string;
    seq: number;
    source_seq: number;
    type: string;
  }[];
  const byStream = (s: string) =>
    rows.filter((r) => r.viewer_class === s).map((r) => `${r.seq}:${r.type}`);
  // Public events reach the three team-level streams.
  for (const s of ["hider_team", "seeker_side", "spectator"]) {
    assertEquals(byStream(s), ["1:GameStarted", "2:GamePaused"]);
  }
  // Resume positions are private to their owner.
  assertEquals(byStream("user_private:a2"), ["1:ResumePositionPinned"]);
  assertEquals(byStream("user_private:host"), ["1:ResumePositionPinned"]);
  assertEquals(byStream("user_private:b1"), ["1:ResumePositionPinned"]);
  assert(!rows.some((r) => r.viewer_class === "user_private:spec"));
  // Subscribers saw the same commits.
  assertEquals(commits.length, 2);
  assertEquals(
    commits[1]!.streams.filter((s) => s.stream === "seeker_side").length,
    1,
  );
  await runtime.stop();
  storage.close();
});

Deno.test("concurrent intents run one at a time, in order", async () => {
  const { storage, runtime, actor } = await setup();
  const results = await Promise.all([
    actor.submit({
      intent: intent("Pause", { reason: "safety" }),
      userId: "usr_a2",
      actor: A2,
    }),
    actor.submit({
      intent: intent("Pause", { reason: "comfort" }),
      userId: "usr_b1",
      actor: B1,
    }),
    actor.submit({
      intent: intent("ApproveResume"),
      userId: "usr_a2",
      actor: A2,
    }),
  ]);
  // The second pause sees the first and is refused. The approval sees the pause.
  assertEquals(results[0]!.ok, true);
  assertEquals(results[1]!.ok, false);
  assertEquals(results[2]!.ok, true);
  const seqs = (storage.main.prepare(
    "SELECT seq FROM game_events WHERE game_id = 'gam_1' ORDER BY seq",
  ).all() as { seq: number }[]).map((r) => r.seq);
  assertEquals(seqs, seqs.map((_, i) => i + 1));
  await runtime.stop();
  storage.close();
});

Deno.test("a tick is recorded at its scheduled time, not when it fired", async () => {
  const { storage, sim, runtime, actor } = await setup();
  // Jump well past the scheduled day end in one step.
  await sim.advanceTo(at("2026-12-23T20:00:00Z"));
  const row = storage.main.prepare(
    "SELECT at, received_at, actor_user_id FROM game_events WHERE type = 'GameDayEnded'",
  ).get() as {
    at: string;
    received_at: string | null;
    actor_user_id: string | null;
  };
  assertEquals(row.at, "2026-12-23T18:00:00.000Z");
  assertEquals(row.received_at, null);
  assertEquals(row.actor_user_id, null);
  assertEquals(instantToDb(sim.clock.now()), "2026-12-23T20:00:00.000Z");
  assertEquals(actor.deadlines(), []); // rest with no next day: nothing to wait for
  await runtime.stop();
  storage.close();
});

Deno.test("a failed transaction leaves state and log untouched", async () => {
  const { storage, runtime, actor } = await setup();
  const before = actor.lastSeq;
  const stateBefore = actor.state;
  // Make the stream insert fail midway.
  storage.main.exec(
    "CREATE TRIGGER boom BEFORE INSERT ON game_stream_events BEGIN SELECT RAISE(ABORT, 'boom'); END",
  );
  let failed = false;
  try {
    await actor.submit({
      intent: intent("Pause", { reason: "safety" }),
      userId: "usr_a2",
      actor: A2,
    });
  } catch {
    failed = true;
  }
  assert(failed);
  assertEquals(actor.lastSeq, before);
  assertEquals(actor.state, stateBefore);
  assertEquals(
    (storage.main.prepare("SELECT COUNT(*) AS n FROM game_events").get() as {
      n: number;
    }).n,
    before,
  );
  storage.main.exec("DROP TRIGGER boom");
  const ok = await actor.submit({
    intent: intent("Pause", { reason: "safety" }),
    userId: "usr_a2",
    actor: A2,
  });
  assertEquals(ok.ok, true);
  await runtime.stop();
  storage.close();
});

Deno.test("sim time moves only when told to", async () => {
  const { sim, runtime, storage } = await setup();
  assertEquals(sim.clock.now(), T0);
  await sim.advance(minutes(5));
  assertEquals(sim.clock.now(), T0.add({ minutes: 5 }));
  await runtime.stop();
  storage.close();
});
