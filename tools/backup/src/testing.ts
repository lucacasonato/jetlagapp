// Helpers for tests and the local end-to-end script.
import type { DatabaseSync } from "node:sqlite";
import { mainMigrations, openMigrated } from "@jetlag/server/db";

const T0 = "2026-12-22T18:11:00.000Z";

/** A migrated `main.db` with a user, a game and `events` events. */
export function createMainDb(path: string, events = 5): DatabaseSync {
  const { db } = openMigrated(path, mainMigrations);
  seedGame(db, "gam_1", events);
  return db;
}

export function seedGame(db: DatabaseSync, id: string, events: number): void {
  const owner = `usr_owner_${id}`;
  db.prepare(
    `INSERT INTO users (id, display_name, locale, default_units, created_at)
     VALUES (?, 'Ada', 'en', 'metric', ?)`,
  ).run(owner, T0);
  db.prepare(
    `INSERT INTO player_maps (id, owner_user_id, title, visibility, created_at)
     VALUES (?, ?, 'Map', 'private', ?)`,
  ).run(`map_${id}`, owner, T0);
  db.prepare(
    `INSERT INTO player_map_versions (id, map_id, version, definition_json, status)
     VALUES (?, ?, 1, '{}', 'ready')`,
  ).run(`mpv_${id}`, `map_${id}`);
  db.prepare(
    `INSERT INTO rooms (id, owner_user_id, map_version_id, time_zone, settings_json, status, created_at)
     VALUES (?, ?, ?, 'Europe/Zurich', '{}', 'started', ?)`,
  ).run(id, owner, `mpv_${id}`, T0);
  db.prepare(
    `INSERT INTO games (id, rules_version, geo_engine_version, content_version,
       seed_commitment, started_at)
     VALUES (?, '1.0.0', '1.0.0', '1.0.0', 'abc', ?)`,
  ).run(id, T0);
  appendEvents(db, id, events);
}

/** Appends `count` events after the game's last one. */
export function appendEvents(
  db: DatabaseSync,
  gameId: string,
  count: number,
): void {
  const last = (db.prepare(
    "SELECT COALESCE(MAX(seq), 0) AS seq FROM game_events WHERE game_id = ?",
  ).get(gameId) as { seq: number }).seq;
  const insert = db.prepare(
    `INSERT INTO game_events (game_id, seq, type, schema_version, at, payload_json)
     VALUES (?, ?, 'test.happened', 1, ?, ?)`,
  );
  for (let n = last + 1; n <= last + count; n++) {
    insert.run(gameId, n, T0, JSON.stringify({ n, note: "héllo \u{1F5FA}" }));
  }
}
