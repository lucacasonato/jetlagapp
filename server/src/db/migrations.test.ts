import { assert, assertEquals, assertThrows } from "@std/assert";
import type { DatabaseSync } from "node:sqlite";
import { currentVersion, migrate } from "./migrate.ts";
import { ephemeralMigrations, mainMigrations } from "./migrations.ts";
import { openDatabase, openStorage } from "./open.ts";
import { seedGame, seedUser, T0, tableNames } from "./testing.ts";

const MAIN_TABLES = [
  "admin_audit",
  "admin_device_codes",
  "admin_users",
  "app_bundles",
  "bundle_channels",
  "ci_tokens",
  "data_exports",
  "devices",
  "editions",
  "entitlements",
  "game_annotations",
  "game_events",
  "game_snapshots",
  "game_stream_events",
  "games",
  "geo_computations",
  "intent_results",
  "invites",
  "jobs",
  "map_blob_gc",
  "map_builds",
  "map_draft_ops",
  "map_drafts",
  "map_sandboxes",
  "media_objects",
  "oauth_identities",
  "passkey_challenges",
  "passkeys",
  "player_map_versions",
  "player_maps",
  "products",
  "rate_events",
  "room_members",
  "rooms",
  "schedule_index",
  "security_audit",
  "session_refresh_history",
  "sessions",
  "social_nonces",
  "teams",
  "unlock_attempts",
  "unlock_bank",
  "unlock_imports",
  "unlock_issued",
  "user_contacts",
  "users",
  "verification_challenges",
];

const EPHEMERAL_TABLES = [
  "bundle_health",
  "bundle_health_events",
  "bundle_health_fingerprints",
  "bundle_health_sessions",
  "client_errors",
  "email_outbox",
  "heartbeat",
  "idempotency_keys",
  "location_latest",
  "location_samples",
  "push_outbox",
];

function memory(): DatabaseSync {
  return openDatabase(":memory:");
}

Deno.test("main.db migrates from empty to the full 05 §3.3 schema", () => {
  const db = memory();
  const result = migrate(db, mainMigrations);
  assertEquals(result.from, 0);
  assertEquals(result.to, mainMigrations.length);
  assertEquals(currentVersion(db), mainMigrations.length);
  assertEquals(tableNames(db), MAIN_TABLES);
});

Deno.test("ephemeral.db migrates from empty", () => {
  const db = memory();
  migrate(db, ephemeralMigrations);
  assertEquals(tableNames(db), EPHEMERAL_TABLES);
});

Deno.test("migrating twice changes nothing", () => {
  const db = memory();
  migrate(db, mainMigrations);
  assertEquals(migrate(db, mainMigrations).applied, []);
});

Deno.test("main.db upgrades from a seeded older version and keeps its data", () => {
  const db = memory();
  // An older build: identity, unlock and maps only.
  migrate(db, mainMigrations.slice(0, 3));
  assertEquals(currentVersion(db), 3);
  seedUser(db, "usr_old");
  db.prepare(
    `INSERT INTO player_maps (id, owner_user_id, title, visibility, created_at)
     VALUES ('map_old', 'usr_old', 'Old map', 'private', ?)`,
  ).run(T0);
  db.prepare(
    `INSERT INTO player_map_versions (id, map_id, version, definition_json, status)
     VALUES ('mpv_old', 'map_old', 1, '{"a":1}', 'ready')`,
  ).run();

  const result = migrate(db, mainMigrations);
  assertEquals(result.from, 3);
  assertEquals(result.applied, mainMigrations.slice(3).map((m) => m.name));
  assertEquals(tableNames(db), MAIN_TABLES);

  assertEquals(
    db.prepare(
      "SELECT display_name, created_at FROM users WHERE id = 'usr_old'",
    )
      .get(),
    { display_name: "Ada", created_at: T0 },
  );
  assertEquals(
    db.prepare("SELECT definition_json FROM player_map_versions").get(),
    { definition_json: '{"a":1}' },
  );
  // The map keeps its row and gains the new visibility and columns.
  assertEquals(
    db.prepare(
      "SELECT title, visibility, updated_at, deleted_at FROM player_maps",
    ).get(),
    {
      title: "Old map",
      visibility: "private",
      updated_at: T0,
      deleted_at: null,
    },
  );
  assertEquals(
    db.prepare("SELECT lifecycle, changelog FROM player_map_versions").get(),
    { lifecycle: "current", changelog: "" },
  );
  db.prepare("UPDATE player_maps SET visibility = 'public'").run();
  // The new tables work against the old rows.
  db.prepare(
    `INSERT INTO rooms (id, owner_user_id, map_version_id, time_zone, settings_json, status, created_at)
     VALUES ('gam_old', 'usr_old', 'mpv_old', 'Europe/Zurich', '{}', 'lobby', ?)`,
  ).run(T0);
});

Deno.test("an upgrade that fails halfway leaves the old version intact", () => {
  const db = memory();
  migrate(db, mainMigrations.slice(0, 4));
  seedGame(db);
  // Make migration 5 fail: its table name is taken.
  db.exec("CREATE TABLE game_snapshots (x INTEGER) STRICT");
  assertThrows(() => migrate(db, mainMigrations));
  assertEquals(currentVersion(db), 4);
  assertEquals(
    db.prepare("SELECT name FROM sqlite_master WHERE name = 'game_events'")
      .all(),
    [],
  );
});

Deno.test("migration lists match the files on disk", () => {
  for (
    const [dir, list] of [
      ["main", mainMigrations],
      ["ephemeral", ephemeralMigrations],
    ] as const
  ) {
    const root = new URL(`../../migrations/${dir}/`, import.meta.url);
    const files = [...Deno.readDirSync(root)]
      .map((e) => e.name)
      .filter((n) => n.endsWith(".sql"))
      .sort();
    assertEquals(files, list.map((m) => `${m.name}.sql`));
    for (const m of list) {
      assertEquals(
        Deno.readTextFileSync(new URL(`${m.name}.sql`, root)),
        m.sql,
      );
    }
  }
});

interface Column {
  name: string;
  type: string;
}

function columns(db: DatabaseSync, table: string): Column[] {
  return db.prepare(`PRAGMA table_info(${table})`).all() as unknown as Column[];
}

const TIME_COLUMN = /(^at$|_at$|_instant$|_until$|^not_after$|^delete_after$)/;

for (
  const [label, list] of [
    ["main.db", mainMigrations],
    ["ephemeral.db", ephemeralMigrations],
  ] as const
) {
  Deno.test(`${label}: every table is STRICT and time columns are checked TEXT`, () => {
    const db = memory();
    migrate(db, list);
    const tables = db.prepare(
      "SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
    ).all() as { name: string; sql: string }[];
    assert(tables.length > 0);
    let checked = 0;
    for (const { name, sql } of tables) {
      assert(/\)\s*STRICT/.test(sql), `${name} is not STRICT`);
      for (const column of columns(db, name)) {
        if (!TIME_COLUMN.test(column.name)) continue;
        checked++;
        assertEquals(column.type, "TEXT", `${name}.${column.name}`);
        assert(
          sql.includes(`CHECK (${column.name} GLOB `),
          `${name}.${column.name} has no canonical instant CHECK`,
        );
      }
      // No epoch-style integer columns anywhere.
      for (const column of columns(db, name)) {
        if (/(_ms|_epoch|_ts|timestamp)$/.test(column.name)) {
          assert(false, `${name}.${column.name} looks like an epoch column`);
        }
      }
    }
    assert(checked > 0);
  });
}

Deno.test("instant columns reject anything but the canonical form", () => {
  const db = memory();
  migrate(db, mainMigrations);
  const insert = (createdAt: string) =>
    db.prepare(
      `INSERT INTO users (id, display_name, locale, default_units, created_at)
       VALUES (?, 'x', 'en', 'metric', ?)`,
    ).run(createdAt, createdAt);
  insert("2026-12-22T18:11:00.123Z");
  for (
    const bad of [
      "2026-12-22T18:11:00Z", // no fraction
      "2026-12-22T18:11:00.1Z", // one digit
      "2026-12-22T18:11:00.123456Z", // too many digits
      "2026-12-22T18:11:00.123+01:00", // offset
      "2026-12-22 18:11:00.123Z",
      "1766427060123", // epoch
    ]
  ) {
    assertThrows(() => insert(bad), Error, "CHECK", bad);
  }
  // Text order is time order.
  insert("2026-12-22T18:11:00.124Z");
  insert("2026-01-01T00:00:00.000Z");
  assertEquals(
    (db.prepare("SELECT id FROM users ORDER BY created_at").all() as {
      id: string;
    }[]).map((r) => r.id),
    [
      "2026-01-01T00:00:00.000Z",
      "2026-12-22T18:11:00.123Z",
      "2026-12-22T18:11:00.124Z",
    ],
  );
});

Deno.test("foreign keys are enforced", () => {
  const db = memory();
  migrate(db, mainMigrations);
  assertThrows(
    () =>
      db.prepare(
        `INSERT INTO games (id, rules_version, geo_engine_version, content_version,
           seed_commitment, started_at) VALUES ('nope', '1', '1', '1', 'x', ?)`,
      ).run(T0),
    Error,
    "FOREIGN KEY",
  );
});

Deno.test("openStorage creates both files, reopens them and refuses a newer one", () => {
  const dir = Deno.makeTempDirSync();
  try {
    const first = openStorage(`${dir}/data`);
    assertEquals(first.migrations.main.from, 0);
    assertEquals(
      first.main.prepare("PRAGMA journal_mode").get(),
      { journal_mode: "wal" },
    );
    assertEquals(first.main.prepare("PRAGMA foreign_keys").get(), {
      foreign_keys: 1,
    });
    seedUser(first.main);
    first.close();

    const second = openStorage(`${dir}/data`);
    assertEquals(second.migrations.main.applied, []);
    assertEquals(
      second.main.prepare("SELECT COUNT(*) AS n FROM users").get(),
      { n: 1 },
    );
    // Simulate a rollback to an older build.
    second.main.exec(`PRAGMA user_version = ${mainMigrations.length + 1}`);
    second.close();
    assertThrows(
      () => openStorage(`${dir}/data`),
      Error,
      "this build only knows",
    );
    assert(Deno.statSync(`${dir}/data/ephemeral.db`).isFile);
  } finally {
    Deno.removeSync(dir, { recursive: true });
  }
});
