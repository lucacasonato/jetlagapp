// What a room needs before a spec can create one: the base game for the host,
// and a published map version. Nothing in the api grants either yet (the
// stack's seed is a stub), so this writes the stack's database, as
// `tools/simbot/src/provision.ts` does for the bots.
// TODO(SRV-04): replace with the stack's seed once it grants unlocks and maps.
import { DatabaseSync } from "node:sqlite";

const MAP_VERSION = "mpv_e2e_lobby";

/** Where the suite's api keeps its data (`pnpm e2e:web` sets it). */
export function dataDir(): string {
  const dir = process.env["E2E_DATA_DIR"];
  if (dir === undefined || dir === "") {
    throw new Error(
      "E2E_DATA_DIR is not set. Run the suite with `pnpm e2e:web`.",
    );
  }
  return dir;
}

export interface Provisioned {
  readonly mapVersionId: string;
}

/** Gives `userId` the base game and a published map of their own. */
export function provision(userId: string): Provisioned {
  const db = new DatabaseSync(`${dataDir()}/main.db`);
  try {
    db.exec("PRAGMA busy_timeout = 10000");
    const at = new Date().toISOString();
    db.prepare(
      `INSERT INTO entitlements (user_id, product_id, source, granted_at)
       VALUES (?, 'base', 'admin', ?) ON CONFLICT (user_id, product_id) DO NOTHING`,
    ).run(userId, at);
    const mapId = `map_${userId}`;
    const versionId = `${MAP_VERSION}_${userId.slice(-8)}`;
    db.prepare(
      `INSERT OR IGNORE INTO player_maps (id, owner_user_id, title, visibility, created_at)
       VALUES (?, ?, 'Monaco', 'private', ?)`,
    ).run(mapId, userId, at);
    db.prepare(
      `INSERT OR IGNORE INTO player_map_versions (id, map_id, version, definition_json, status)
       VALUES (?, ?, 1, '{}', 'ready')`,
    ).run(versionId, mapId);
    return { mapVersionId: versionId };
  } finally {
    db.close();
  }
}
