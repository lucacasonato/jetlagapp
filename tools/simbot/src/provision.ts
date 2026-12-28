// What a stack needs before bots can create a room: the base game for each
// user, and the Monaco fixture map as a published version.
//
// Nothing in the api grants an entitlement or loads a map from a file (the
// stack's `seed` is still a stub), so this writes the database and the maps
// store directly. It runs where the stack's `DATA_DIR` and `BLOB_DIR` are
// (the in-process stack, or a local one).
// TODO(SRV-04): replace with the stack's seed once it grants unlocks and maps.
import type { DatabaseSync } from "node:sqlite";
import { REAL_MAP_PINS } from "@jetlag/fixtures";
import { fsReader, loadRealMapFromDisk } from "@jetlag/fixtures/node";
import { insertEntitlement } from "../../../server/src/auth/entitlements.ts";
import { instantToDb } from "../../../server/src/db/time.ts";

/** Where map files go: the same layout the pipeline publishes. */
export interface MapsSink {
  put(key: string, bytes: Uint8Array): Promise<unknown>;
}

export interface Provisioned {
  mapVersionId: string;
}

/**
 * Gives every user the base game and publishes Monaco, owned by the first
 * user and unlisted so every user's games can pin it. Safe to repeat.
 */
export async function provision(options: {
  db: DatabaseSync;
  maps: MapsSink;
  userIds: readonly string[];
  now: Temporal.Instant;
}): Promise<Provisioned> {
  const { db, maps, userIds, now } = options;
  for (const userId of userIds) {
    insertEntitlement(db, userId, "base", "admin", now);
  }
  return await publishMonaco({ db, maps, owner: userIds[0], now });
}

/**
 * Puts the Monaco map's files in the maps store and its version in the
 * database, as the pipeline would publish it. A version provisioned before
 * the map access existed (no manifest recorded, no basemap) is brought up to
 * date. `owner` is needed only when the map does not exist yet. Safe to
 * repeat.
 */
export async function publishMonaco(options: {
  db: DatabaseSync;
  maps: MapsSink;
  owner: string | undefined;
  now: Temporal.Instant;
}): Promise<Provisioned> {
  const { db, maps, owner, now } = options;
  const map = await loadRealMapFromDisk("monaco");
  const mapVersionId = map.manifest.mapVersionId;
  const manifest = await fsReader("monaco")(
    `${REAL_MAP_PINS.monaco}.manifest.json`,
  );
  const manifestPath =
    `maps/pm/${mapVersionId}/${map.manifestSha256}.manifest.json`;
  await maps.put(manifestPath, manifest);
  // The basemap too: the clients read it through the map access (SRV-16).
  for (const file of map.manifest.files) {
    if (file.status !== "present") continue;
    const bytes = map.files.get(file.path);
    if (bytes === undefined) continue;
    await maps.put(file.path, bytes);
  }
  const mapId = `map_${mapVersionId}`;
  const exists = db.prepare("SELECT 1 FROM player_maps WHERE id = ?").get(
    mapId,
  ) !== undefined;
  if (!exists) {
    if (owner === undefined) {
      throw new RangeError(
        "the Monaco map does not exist yet: it needs an owner",
      );
    }
    db.prepare(
      `INSERT INTO player_maps (id, owner_user_id, title, visibility, created_at)
       VALUES (?, ?, 'Monaco', 'unlisted', ?)`,
    ).run(mapId, owner, instantToDb(now));
  }
  // Every game brings new users, and a private map is only usable by its
  // owner (the first user of the first game). A stack provisioned before
  // this stays private, so make it usable for all. A public map stays public.
  db.prepare(
    "UPDATE player_maps SET visibility = 'unlisted' WHERE id = ? AND visibility = 'private'",
  ).run(mapId);
  db.prepare(
    `INSERT OR IGNORE INTO player_map_versions (id, map_id, version, definition_json, status)
     VALUES (?, ?, 1, '{}', 'ready')`,
  ).run(mapVersionId, mapId);
  // The map access signs links to the files the manifest names.
  db.prepare(
    `UPDATE player_map_versions SET manifest_path = ?, manifest_sha256 = ?
     WHERE id = ?`,
  ).run(manifestPath, map.manifestSha256, mapVersionId);
  return { mapVersionId };
}
