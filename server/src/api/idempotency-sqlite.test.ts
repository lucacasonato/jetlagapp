import { assert, assertEquals, assertThrows } from "@std/assert";
import { migrate } from "../db/migrate.ts";
import { ephemeralMigrations } from "../db/migrations.ts";
import { openDatabase, openStorage } from "../db/open.ts";
import type { BeginInput } from "./idempotency.ts";
import { SqliteIdempotencyStore } from "./idempotency-sqlite.ts";

const T0 = Temporal.Instant.from("2026-12-23T10:00:00Z");
const hours = (hours: number) => Temporal.Duration.from({ hours });
const minutes = (minutes: number) => Temporal.Duration.from({ minutes });

function setup() {
  const storage = openStorage(":memory:");
  return { storage, store: new SqliteIdempotencyStore(storage.ephemeral) };
}

const input = (over: Partial<BeginInput> = {}): BeginInput => ({
  scope: "usr_a",
  key: "key-1",
  fingerprint: "fp-1",
  now: T0,
  expiresAt: T0.add(hours(24)),
  pendingUntil: T0.add(minutes(2)),
  ...over,
});

const OK = { kind: "ok", output: { a: 1 } } as const;

Deno.test("first answer is replayed to a retry, a different body conflicts", async () => {
  const { storage, store } = setup();
  assertEquals(await store.begin(input()), { state: "new" });
  assertEquals(await store.begin(input()), { state: "in_progress" });
  await store.complete("usr_a", "key-1", OK);
  assertEquals(await store.begin(input()), { state: "replay", result: OK });
  assertEquals(await store.begin(input({ fingerprint: "fp-2" })), {
    state: "conflict",
  });
  // Scopes never meet.
  assertEquals(await store.begin(input({ scope: "usr_b" })), { state: "new" });
  storage.close();
});

Deno.test("problems are replayed too", async () => {
  const { storage, store } = setup();
  await store.begin(input());
  const problem = {
    kind: "problem",
    code: "request.invalid",
    data: {},
  } as const;
  await store.complete("usr_a", "key-1", problem);
  assertEquals(await store.begin(input()), {
    state: "replay",
    result: problem,
  });
  storage.close();
});

Deno.test("release frees the key, an abandoned reservation frees itself", async () => {
  const { storage, store } = setup();
  await store.begin(input());
  await store.release("usr_a", "key-1");
  assertEquals(await store.begin(input()), { state: "new" });
  // Never completed: busy until `pendingUntil`, then free again.
  assertEquals(await store.begin(input({ now: T0.add(minutes(1)) })), {
    state: "in_progress",
  });
  assertEquals(await store.begin(input({ now: T0.add(minutes(3)) })), {
    state: "new",
  });
  storage.close();
});

Deno.test("an expired result is a new request", async () => {
  const { storage, store } = setup();
  await store.begin(input());
  await store.complete("usr_a", "key-1", OK);
  assertEquals(await store.begin(input({ now: T0.add(hours(25)) })), {
    state: "new",
  });
  storage.close();
});

Deno.test("results survive reopening the database", async () => {
  const dir = Deno.makeTempDirSync();
  try {
    const first = openStorage(dir);
    const a = new SqliteIdempotencyStore(first.ephemeral);
    await a.begin(input());
    await a.complete("usr_a", "key-1", OK);
    first.close();
    const second = openStorage(dir);
    const b = new SqliteIdempotencyStore(second.ephemeral);
    assertEquals(await b.begin(input()), { state: "replay", result: OK });
    second.close();
  } finally {
    Deno.removeSync(dir, { recursive: true });
  }
});

Deno.test("purge removes expired results and abandoned reservations only", async () => {
  const { storage, store } = setup();
  // Expires in 24 h.
  await store.begin(input({ key: "old" }));
  await store.complete("usr_a", "old", OK);
  // Expires in 48 h.
  await store.begin(input({ key: "later", expiresAt: T0.add(hours(48)) }));
  await store.complete("usr_a", "later", OK);
  // Never completed.
  await store.begin(input({ key: "abandoned" }));
  // Still running at the purge.
  await store.begin(
    input({
      key: "running",
      expiresAt: T0.add(hours(48)),
      pendingUntil: T0.add(hours(30)),
    }),
  );
  assertEquals(store.purge(T0.add(hours(1))), 1);
  assertEquals(store.purge(T0.add(hours(25))), 1);
  const left = storage.ephemeral.prepare(
    "SELECT key FROM idempotency_keys ORDER BY key",
  ).all() as { key: string }[];
  assertEquals(left.map((r) => r.key), ["later", "running"]);
  // Nothing is kept for good: the store takes no row without an expiry.
  assertThrows(() =>
    storage.ephemeral.prepare(
      `INSERT INTO idempotency_keys (scope, key, fingerprint, expires_at, pending_until)
       VALUES ('usr_a', 'x', 'fp', NULL, '2026-12-23T10:02:00.000Z')`,
    ).run()
  );
  storage.close();
});

Deno.test("migration 0005 gives rows stored with no expiry a 24 hour one", () => {
  const db = openDatabase(":memory:");
  migrate(db, ephemeralMigrations.slice(0, 4));
  const insert = db.prepare(
    `INSERT INTO idempotency_keys
       (scope, key, fingerprint, expires_at, pending_until, result_json)
     VALUES (?, ?, 'fp', ?, '2026-12-23T10:02:00.000Z', '{}')`,
  );
  insert.run("usr_a", "forever", null);
  insert.run("usr_a", "dated", "2026-12-24T10:00:00.000Z");
  migrate(db, ephemeralMigrations);
  const rows = db.prepare(
    "SELECT key, expires_at FROM idempotency_keys ORDER BY key",
  ).all() as { key: string; expires_at: string }[];
  assertEquals(rows.map((r) => r.key), ["dated", "forever"]);
  assertEquals(rows[0]!.expires_at, "2026-12-24T10:00:00.000Z");
  // 24 hours from the migration run, in the stored format.
  assert(/^20\d\d-\d\d-\d\dT[\d:.]+Z$/.test(rows[1]!.expires_at));
  db.close();
});
