// Helpers for tests: rows the foreign keys need before a game can exist.
import type { DatabaseSync } from "node:sqlite";

export const T0 = "2026-12-22T18:11:00.000Z";

export function seedUser(db: DatabaseSync, id = "usr_1"): void {
  db.prepare(
    `INSERT INTO users (id, display_name, locale, default_units, created_at)
     VALUES (?, 'Ada', 'en', 'metric', ?)`,
  ).run(id, T0);
}

/** A user, map, map version, room and game, all with the given id suffix. */
export function seedGame(db: DatabaseSync, id = "gam_1"): void {
  const owner = `usr_owner_${id}`;
  seedUser(db, owner);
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
}

export function tableNames(db: DatabaseSync): string[] {
  return (db.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
  ).all() as { name: string }[]).map((r) => r.name);
}
