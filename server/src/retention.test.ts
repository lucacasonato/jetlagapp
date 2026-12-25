// Retention (05 §13 P1, P4): each table with a stated retention loses its old
// rows on the schedule `startServer` sets up, on the injected clock. The
// location purge is wired by `stack.ts` and tested in `location/retention.test.ts`.
import { assertEquals } from "@std/assert";
import { zErrorReport } from "@jetlag/api";
import type { DatabaseSync } from "node:sqlite";
import { SqliteIdempotencyStore } from "./api/idempotency-sqlite.ts";
import { purgeSecurityAudit, securityAudit } from "./auth/audit.ts";
import { parseConfig } from "./config.ts";
import { openStorage } from "./db/open.ts";
import { SimTime } from "./game/time-source.ts";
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

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function audit(db: DatabaseSync, at: Temporal.Instant, kind: string) {
  securityAudit(db, at, { userId: null, kind });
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
  assertEquals(errorFingerprints(ephemeral), ["b".repeat(16)]);
  assertEquals(idempotencyKeys(ephemeral), ["key-new"]);
  const swept = lines.filter((l) => l.event === "retention.swept");
  assertEquals(
    swept.map((l) => [l.sweep, l.count]).toSorted(),
    [["client_errors", 1], ["idempotency_keys", 1], ["security_audit", 1]],
  );

  // Time passes. The idempotency sweep runs every 15 minutes, the others
  // every 6 hours.
  await sim.advance(hours(25));
  assertEquals(idempotencyKeys(ephemeral), []);
  assertEquals(errorFingerprints(ephemeral), ["b".repeat(16)]);
  await sim.advance(days(5));
  assertEquals(errorFingerprints(ephemeral), []);
  await sim.advance(days(336));
  assertEquals(auditKinds(main), []);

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
