import { assert, assertEquals, assertThrows } from "@std/assert";
import { EventStore, EventStoreError } from "./event-store.ts";
import type { NewEvent } from "./event-store.ts";
import { migrate } from "./migrate.ts";
import { mainMigrations } from "./migrations.ts";
import { openDatabase } from "./open.ts";
import { seedGame } from "./testing.ts";
import { transaction } from "./transaction.ts";

function setup(options: { snapshotInterval?: number } = {}) {
  const db = openDatabase(":memory:");
  migrate(db, mainMigrations);
  seedGame(db, "gam_1");
  return { db, store: new EventStore(db, options) };
}

const at = (s: string) => Temporal.Instant.from(s);

function event(n: number, extra: Partial<NewEvent> = {}): NewEvent {
  return {
    type: "test.happened",
    schemaVersion: 1,
    at: at("2026-12-22T18:00:00Z").add({ seconds: n }),
    payload: { n },
    ...extra,
  };
}

Deno.test("append assigns contiguous seq starting at 1", () => {
  const { store } = setup();
  assertEquals(store.lastSeq("gam_1"), 0);
  const first = store.append("gam_1", [event(1), event(2)]);
  assertEquals(first.map((e) => e.seq), [1, 2]);
  const second = store.append("gam_1", [event(3)]);
  assertEquals(second.map((e) => e.seq), [3]);
  assertEquals(store.lastSeq("gam_1"), 3);
});

Deno.test("events round-trip with times, ids and payloads", () => {
  const { store } = setup();
  const written = store.append("gam_1", [
    event(1, {
      receivedAt: at("2026-12-22T18:00:01.5Z"),
      actorUserId: "usr_x",
      requestId: "req_1",
      payload: { nested: { list: [1, "two", null, true] } },
    }),
    event(2),
  ]);
  const read = store.read("gam_1");
  assertEquals(read, written);
  assert(read[0].at instanceof Temporal.Instant);
  assertEquals(read[0].receivedAt?.toString(), "2026-12-22T18:00:01.5Z");
  assertEquals(read[1].receivedAt, undefined);
  assertEquals(read[1].actorUserId, undefined);
});

Deno.test("times are stored as canonical strings", () => {
  const { db, store } = setup();
  store.append("gam_1", [
    event(1, { at: at("2026-12-22T18:00:00Z") }),
  ]);
  assertEquals(
    db.prepare("SELECT at, typeof(at) AS t FROM game_events").get(),
    { at: "2026-12-22T18:00:00.000Z", t: "text" },
  );
});

Deno.test("read supports afterSeq, toSeq and limit", () => {
  const { store } = setup();
  store.append("gam_1", [1, 2, 3, 4, 5].map((n) => event(n)));
  const seqs = (o: Parameters<EventStore["read"]>[1]) =>
    store.read("gam_1", o).map((e) => e.seq);
  assertEquals(seqs({ afterSeq: 2 }), [3, 4, 5]);
  assertEquals(seqs({ afterSeq: 1, toSeq: 3 }), [2, 3]);
  assertEquals(seqs({ limit: 2 }), [1, 2]);
  assertEquals(seqs({ afterSeq: 5 }), []);
});

Deno.test("games keep separate sequences", () => {
  const { db, store } = setup();
  seedGame(db, "gam_2");
  store.append("gam_1", [event(1), event(2)]);
  store.append("gam_2", [event(1)]);
  assertEquals(store.lastSeq("gam_1"), 2);
  assertEquals(store.lastSeq("gam_2"), 1);
});

Deno.test("expectedLastSeq detects a lost race", () => {
  const { store } = setup();
  store.append("gam_1", [event(1)], { expectedLastSeq: 0 });
  const error = assertThrows(
    () => store.append("gam_1", [event(2)], { expectedLastSeq: 0 }),
    EventStoreError,
  );
  assertEquals(error.code, "events.sequence_conflict");
  assertEquals(store.lastSeq("gam_1"), 1);
});

Deno.test("a failing batch appends nothing", () => {
  const { store } = setup();
  assertThrows(() =>
    store.append("gam_1", [
      event(1),
      // Not valid JSON-able payload: BigInt makes JSON.stringify throw.
      event(2, { payload: 1n as unknown as number }),
    ])
  );
  assertEquals(store.lastSeq("gam_1"), 0);
  assertEquals(store.read("gam_1"), []);
});

Deno.test("an unknown game is refused", () => {
  const { store } = setup();
  assertThrows(() => store.append("gam_missing", [event(1)]), Error, "FOREIGN");
});

Deno.test("the log is append-only: no update, no delete, no gaps", () => {
  const { db, store } = setup();
  store.append("gam_1", [event(1), event(2)]);
  assertThrows(
    () => db.exec("UPDATE game_events SET type = 'x'"),
    Error,
    "append-only",
  );
  assertThrows(
    () => db.exec("DELETE FROM game_events WHERE seq = 2"),
    Error,
    "append-only",
  );
  assertThrows(
    () =>
      db.exec(
        `INSERT INTO game_events (game_id, seq, type, schema_version, at, payload_json)
         VALUES ('gam_1', 5, 't', 1, '2026-12-22T18:00:00.000Z', '{}')`,
      ),
    Error,
    "last seq + 1",
  );
  assertThrows(
    () =>
      db.exec(
        `INSERT INTO game_events (game_id, seq, type, schema_version, at, payload_json)
         VALUES ('gam_1', 2, 't', 1, '2026-12-22T18:00:00.000Z', '{}')`,
      ),
    Error,
    "last seq + 1",
  );
  assertEquals(store.lastSeq("gam_1"), 2);
});

Deno.test("append joins the caller's transaction and rolls back with it", () => {
  const { db, store } = setup();
  assertThrows(() =>
    transaction(db, () => {
      store.append("gam_1", [event(1), event(2)]);
      db.prepare(
        `INSERT INTO intent_results (game_id, user_id, request_id, result_json, received_at)
         VALUES ('gam_1', 'usr_1', 'req_1', '{}', '2026-12-22T18:00:00.000Z')`,
      ).run();
      throw new Error("abort");
    })
  );
  assertEquals(store.lastSeq("gam_1"), 0);
  assertEquals(
    db.prepare("SELECT COUNT(*) AS n FROM intent_results").get(),
    { n: 0 },
  );
  assertEquals(db.isTransaction, false);

  transaction(db, () => {
    store.append("gam_1", [event(1)]);
    store.append("gam_1", [event(2)]);
  });
  assertEquals(store.lastSeq("gam_1"), 2);
});

Deno.test("a failed append inside a transaction undoes only itself", () => {
  const { db, store } = setup();
  transaction(db, () => {
    store.append("gam_1", [event(1)]);
    assertThrows(() =>
      store.append("gam_1", [event(2)], { expectedLastSeq: 7 })
    );
    store.append("gam_1", [event(2)]);
  });
  assertEquals(store.lastSeq("gam_1"), 2);
});

Deno.test("snapshots round-trip and mark the game", () => {
  const { db, store } = setup();
  store.append("gam_1", [1, 2, 3].map((n) => event(n)));
  const state = { turn: 3, hands: [["a", "b"], []], secret: null };
  store.saveSnapshot({ gameId: "gam_1", seq: 3, schemaVersion: 7, state });
  assertEquals(store.latestSnapshot("gam_1", 7), {
    gameId: "gam_1",
    seq: 3,
    schemaVersion: 7,
    state,
  });
  assertEquals(
    db.prepare("SELECT last_snapshot_seq AS s FROM games WHERE id = 'gam_1'")
      .get(),
    { s: 3 },
  );
  // Stored compressed, not as plain JSON text.
  const row = db.prepare(
    "SELECT state_json AS b, typeof(state_json) AS t FROM game_snapshots",
  )
    .get() as { b: Uint8Array; t: string };
  assertEquals(row.t, "blob");
  assertEquals([...row.b.slice(0, 4)], [0x28, 0xb5, 0x2f, 0xfd]); // zstd magic
});

Deno.test("load returns the latest snapshot and the events after it", () => {
  const { store } = setup();
  store.append("gam_1", [1, 2, 3, 4].map((n) => event(n)));
  assertEquals(store.load("gam_1", 1).snapshot, undefined);
  assertEquals(store.load("gam_1", 1).events.map((e) => e.seq), [1, 2, 3, 4]);

  store.saveSnapshot({ gameId: "gam_1", seq: 2, schemaVersion: 1, state: "a" });
  store.saveSnapshot({ gameId: "gam_1", seq: 3, schemaVersion: 1, state: "b" });
  const loaded = store.load("gam_1", 1);
  assertEquals(loaded.snapshot?.state, "b");
  assertEquals(loaded.events.map((e) => e.seq), [4]);
});

Deno.test("a snapshot with an old state version is ignored and can be discarded", () => {
  const { db, store } = setup();
  store.append("gam_1", [1, 2, 3].map((n) => event(n)));
  store.saveSnapshot({
    gameId: "gam_1",
    seq: 3,
    schemaVersion: 1,
    state: "old",
  });
  const loaded = store.load("gam_1", 2);
  assertEquals(loaded.snapshot, undefined);
  assertEquals(loaded.events.map((e) => e.seq), [1, 2, 3]);

  store.discardStaleSnapshots("gam_1", 2);
  assertEquals(
    db.prepare("SELECT COUNT(*) AS n FROM game_snapshots").get(),
    { n: 0 },
  );
});

Deno.test("a snapshot past the end of the log is refused", () => {
  const { store } = setup();
  store.append("gam_1", [event(1)]);
  const error = assertThrows(
    () =>
      store.saveSnapshot({
        gameId: "gam_1",
        seq: 2,
        schemaVersion: 1,
        state: {},
      }),
    EventStoreError,
  );
  assertEquals(error.code, "events.snapshot_ahead_of_log");
});

Deno.test("needsSnapshot fires every snapshotInterval events", () => {
  const { store } = setup({ snapshotInterval: 3 });
  store.append("gam_1", [event(1), event(2)]);
  assertEquals(store.needsSnapshot("gam_1"), false);
  store.append("gam_1", [event(3)]);
  assertEquals(store.needsSnapshot("gam_1"), true);
  store.saveSnapshot({ gameId: "gam_1", seq: 3, schemaVersion: 1, state: {} });
  assertEquals(store.needsSnapshot("gam_1"), false);
  store.append("gam_1", [event(4), event(5), event(6)]);
  assertEquals(store.needsSnapshot("gam_1"), true);
});

Deno.test("the default snapshot interval is 200", () => {
  const { store } = setup();
  store.append("gam_1", Array.from({ length: 199 }, (_, i) => event(i)));
  assertEquals(store.needsSnapshot("gam_1"), false);
  store.append("gam_1", [event(200)]);
  assertEquals(store.needsSnapshot("gam_1"), true);
});

Deno.test("replay from a snapshot equals replay from the start", () => {
  const { store } = setup();
  const events = Array.from({ length: 50 }, (_, i) => event(i + 1));
  store.append("gam_1", events);
  const fold = (start: number, from: ReturnType<EventStore["read"]>) =>
    from.reduce((sum, e) => sum + (e.payload as { n: number }).n, start);
  const full = fold(0, store.read("gam_1"));
  const prefix = fold(0, store.read("gam_1", { toSeq: 20 }));
  store.saveSnapshot({
    gameId: "gam_1",
    seq: 20,
    schemaVersion: 1,
    state: prefix,
  });
  const loaded = store.load("gam_1", 1);
  assertEquals(fold(loaded.snapshot?.state as number, loaded.events), full);
});
