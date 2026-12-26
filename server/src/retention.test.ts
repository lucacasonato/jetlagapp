// Retention (05 §13 P1, P4): each table with a stated retention loses its old
// rows on the schedule `startServer` sets up, on the injected clock. The
// location purge is wired by `stack.ts` and tested in `location/retention.test.ts`.
import { assertEquals } from "@std/assert";
import { zErrorReport } from "@jetlag/api";
import type { DatabaseSync } from "node:sqlite";
import { SqliteIdempotencyStore } from "./api/idempotency-sqlite.ts";
import {
  adminAudit,
  purgeAdminAudit,
  purgeSecurityAudit,
  securityAudit,
} from "./auth/audit.ts";
import { parseConfig } from "./config.ts";
import { openStorage } from "./db/open.ts";
import { instantToDb } from "./db/time.ts";
import { seedUser } from "./db/testing.ts";
import { SimTime } from "./game/time-source.ts";
import { PushOutbox } from "./push/outbox.ts";
import { startServer } from "./start.ts";
import { SqliteClientErrorStore } from "./telemetry/mod.ts";

const T0 = Temporal.Instant.from("2026-12-23T10:00:00Z");
const days = (days: number) => Temporal.Duration.from({ hours: days * 24 });
const hours = (hours: number) => Temporal.Duration.from({ hours });

const REPORT = zErrorReport.parse({
  kind: "js_error",
  platform: "web",
  release: {
    bundleId: "web-abc123",
    nativeBuild: 0,
    bridge: { major: 1, minor: 0 },
  },
  os: "Android 15",
  device: { modelClass: "phone" },
  occurredAt: "2026-12-23T10:00:00.000Z",
  name: "TypeError",
  message: "x is undefined",
  frames: [],
  route: "/games/:id/map",
  breadcrumbs: [],
  count: 1,
});

const OK = { kind: "ok", output: {} } as const;

const keys = (db: DatabaseSync, sql: string): string[] =>
  (db.prepare(sql).all() as { k: string }[]).map((r) => r.k);

const auditKinds = (db: DatabaseSync) =>
  keys(db, "SELECT kind AS k FROM security_audit ORDER BY kind");
const errorFingerprints = (db: DatabaseSync) =>
  keys(db, "SELECT fingerprint AS k FROM client_errors ORDER BY fingerprint");
const idempotencyKeys = (db: DatabaseSync) =>
  keys(db, "SELECT key AS k FROM idempotency_keys ORDER BY key");

const adminAuditKinds = (db: DatabaseSync) =>
  keys(db, "SELECT kind AS k FROM admin_audit ORDER BY kind");
const pushIds = (db: DatabaseSync) =>
  keys(db, "SELECT id AS k FROM push_outbox ORDER BY id");
const symbolication = (db: DatabaseSync, fingerprint: string) =>
  (db.prepare("SELECT symbolication FROM client_errors WHERE fingerprint = ?")
    .get(fingerprint) as { symbolication: string | null }).symbolication;

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function audit(db: DatabaseSync, at: Temporal.Instant, kind: string) {
  securityAudit(db, at, { userId: null, kind });
}

function adminRow(db: DatabaseSync, at: Temporal.Instant, kind: string) {
  const known = db.prepare("SELECT id FROM admin_users WHERE id = 'adm_1'")
    .get();
  if (known === undefined) {
    seedUser(db, "usr_admin");
    db.prepare(
      "INSERT INTO admin_users (id, user_id, created_at) VALUES ('adm_1', 'usr_admin', ?)",
    ).run(instantToDb(T0));
  }
  adminAudit(db, at, { adminId: "adm_1", kind });
}

/** A push whose retries stop at `notAfter`, in the state `status`. */
function push(
  db: DatabaseSync,
  id: string,
  notAfter: Temporal.Instant,
  status: "pending" | "sent" | "failed" | "expired",
) {
  const outbox = new PushOutbox(db);
  outbox.enqueue({
    id,
    deviceId: "dev_1",
    gameId: null,
    messageKey: "push.test",
    args: {},
    locale: "en",
    collapseKey: null,
    notAfter,
    urgency: "normal",
    channel: "game",
    context: {},
    data: {},
  });
  if (status !== "pending") outbox.finish(id, status);
}

async function idempotent(
  store: SqliteIdempotencyStore,
  key: string,
  now: Temporal.Instant,
) {
  await store.begin({
    scope: "usr_a",
    key,
    fingerprint: "fp",
    now,
    expiresAt: now.add(hours(24)),
    pendingUntil: now.add(Temporal.Duration.from({ minutes: 2 })),
  });
  await store.complete("usr_a", key, OK);
}

Deno.test("security audit rows older than a year go, newer ones stay", () => {
  const storage = openStorage(":memory:");
  const db = storage.main;
  audit(db, T0.subtract(days(366)), "old");
  audit(db, T0.subtract(days(365)), "edge");
  audit(db, T0.subtract(days(364)), "recent");
  assertEquals(purgeSecurityAudit(db, T0), 1);
  assertEquals(auditKinds(db), ["edge", "recent"]);
  assertEquals(purgeSecurityAudit(db, T0.add(days(1))), 1);
  assertEquals(auditKinds(db), ["recent"]);
  storage.close();
});

Deno.test("admin audit rows older than two years go, newer ones stay", () => {
  const storage = openStorage(":memory:");
  const db = storage.main;
  adminRow(db, T0.subtract(days(2 * 365 + 1)), "old");
  adminRow(db, T0.subtract(days(2 * 365)), "edge");
  adminRow(db, T0.subtract(days(366)), "recent");
  assertEquals(purgeAdminAudit(db, T0), 1);
  assertEquals(adminAuditKinds(db), ["edge", "recent"]);
  assertEquals(purgeAdminAudit(db, T0.add(days(1))), 1);
  assertEquals(adminAuditKinds(db), ["recent"]);
  storage.close();
});

Deno.test("push outbox: finished rows go a day after their last retry, pending ones stay", () => {
  const storage = openStorage(":memory:");
  const db = storage.ephemeral;
  const outbox = new PushOutbox(db);
  const before = T0.subtract(hours(25));
  push(db, "sent_old", before, "sent");
  push(db, "failed_old", before, "failed");
  push(db, "expired_old", before, "expired");
  push(db, "sent_new", T0.subtract(hours(23)), "sent");
  push(db, "pending_old", before, "pending");
  assertEquals(outbox.prune(T0.subtract(hours(24))), 3);
  assertEquals(pushIds(db), ["pending_old", "sent_new"]);
  storage.close();
});

Deno.test("startServer sweeps old rows of every table now and on its schedule", async () => {
  const sim = new SimTime(T0);
  const storage = openStorage(":memory:");
  const { main, ephemeral } = storage;
  const errors = new SqliteClientErrorStore(ephemeral);
  const idempotency = new SqliteIdempotencyStore(ephemeral);
  const record = (fingerprint: string, now: Temporal.Instant) =>
    errors.record({ fingerprint, report: REPORT, now, count: 1 });

  // Old when the server starts.
  audit(main, T0.subtract(days(400)), "audit.old");
  audit(main, T0.subtract(days(30)), "audit.new");
  record("a".repeat(16), T0.subtract(days(31)));
  record("b".repeat(16), T0.subtract(days(29)));
  adminRow(main, T0.subtract(days(2 * 365 + 10)), "admin.old");
  adminRow(main, T0.subtract(days(330)), "admin.new");
  push(ephemeral, "push-old", T0.subtract(days(3)), "sent");
  push(ephemeral, "push-new", T0.add({ minutes: 30 }), "sent");
  await idempotent(idempotency, "key-old", T0.subtract(days(2)));
  await idempotent(idempotency, "key-new", T0.subtract(hours(1)));

  const lines: Record<string, unknown>[] = [];
  const server = startServer(
    parseConfig({ APP_ENV: "test", HOST: "127.0.0.1", PORT: "0" }),
    {
      clock: sim.clock,
      scheduler: sim.scheduler,
      storage,
      sink: (line) => lines.push(JSON.parse(line)),
    },
  );
  await settle();
  assertEquals(auditKinds(main), ["audit.new"]);
  assertEquals(adminAuditKinds(main), ["admin.new"]);
  assertEquals(pushIds(ephemeral), ["push-new"]);
  assertEquals(errorFingerprints(ephemeral), ["b".repeat(16)]);
  assertEquals(idempotencyKeys(ephemeral), ["key-new"]);
  const swept = lines.filter((l) => l.event === "retention.swept");
  assertEquals(
    swept.map((l) => [l.sweep, l.count]).toSorted(),
    [
      ["admin_audit", 1],
      ["client_errors", 1],
      ["idempotency_keys", 1],
      ["push_outbox", 1],
      ["security_audit", 1],
      // The one fingerprint that had no stack yet.
      ["symbolicate_errors", 1],
    ],
  );
  assertEquals(symbolication(ephemeral, "b".repeat(16)) !== null, true);

  // A fingerprint that arrives later is resolved by the next symbolication
  // sweep, not only when an admin opens it.
  record("c".repeat(16), sim.clock.now());
  assertEquals(symbolication(ephemeral, "c".repeat(16)), null);
  await sim.advance(Temporal.Duration.from({ minutes: 5 }));
  assertEquals(symbolication(ephemeral, "c".repeat(16)) !== null, true);
  ephemeral.prepare("DELETE FROM client_errors WHERE fingerprint = ?").run(
    "c".repeat(16),
  );

  // Time passes. The idempotency sweep runs every 15 minutes, the others
  // every 6 hours.
  await sim.advance(hours(25));
  assertEquals(idempotencyKeys(ephemeral), []);
  assertEquals(errorFingerprints(ephemeral), ["b".repeat(16)]);
  // The push that could still be retried at start goes a day after its end.
  assertEquals(pushIds(ephemeral), []);
  await sim.advance(days(5));
  assertEquals(errorFingerprints(ephemeral), []);
  await sim.advance(days(336));
  assertEquals(auditKinds(main), []);
  assertEquals(adminAuditKinds(main), ["admin.new"]);
  // 330 days old at start, so it goes after 400 days.
  await sim.advance(days(60));
  assertEquals(adminAuditKinds(main), []);

  // Only names and counts are logged.
  for (
    const line of lines.filter((l) => String(l.event).startsWith("retention."))
  ) {
    assertEquals(
      Object.keys(line).filter((k) =>
        !["sweep", "count", "event", "level", "message", "timestamp"]
          .includes(k)
      ),
      [],
    );
  }

  await server.shutdown();
  assertEquals(sim.scheduler.pending, 0);
  storage.close();
});
