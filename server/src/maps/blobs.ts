// Deleting the files of map versions that are gone from the `maps` bucket
// (02 §1.12). `MapLibrary` queues a version's prefix (`pm/{versionId}/`) in
// `map_blob_gc` when it deletes the version or the map's unpublished build
// outputs. This runs from the sweep, after the wait (`BLOB_GRACE`), and only
// deletes a prefix that nothing uses at that moment.
import type { DatabaseSync } from "node:sqlite";
import type { Clock } from "@jetlag/time";
import { instantToDb } from "../db/time.ts";
import type { BlobStore } from "../drivers/blob.ts";
import type { Logger } from "../log.ts";

export interface BlobCollectorOptions {
  db: DatabaseSync;
  clock: Clock;
  store: BlobStore;
  logger?: Logger | undefined;
}

/**
 * Deletes the files of every queued prefix that is due and not in use: no
 * version row has its id (a build of the same inputs made it again, in this
 * map or another) and no build record of any map points at it. A prefix in use
 * is only dropped from the queue. The manifest goes first, so a half-deleted
 * version never looks finished to the pipeline. A bucket error leaves the
 * prefix queued for the next sweep. Returns the number of prefixes cleared.
 */
export async function collectBlobs(
  options: BlobCollectorOptions,
): Promise<number> {
  const { db, clock, store, logger } = options;
  const due = db.prepare(
    "SELECT prefix, version_id FROM map_blob_gc WHERE due_at <= ? ORDER BY due_at, prefix",
  ).all(instantToDb(clock.now())) as unknown as {
    prefix: string;
    version_id: string;
  }[];
  const inUse = db.prepare(
    `SELECT 1 WHERE EXISTS (SELECT 1 FROM player_map_versions WHERE id = ?)
       OR EXISTS (SELECT 1 FROM map_builds
                  WHERE json_extract(summary_json, '$.mapVersionId') = ?)`,
  );
  const done = db.prepare("DELETE FROM map_blob_gc WHERE prefix = ?");
  let cleared = 0;
  for (const { prefix, version_id } of due) {
    try {
      if (inUse.get(version_id, version_id) === undefined) {
        const keys = (await store.list(prefix)).map((b) => b.key);
        keys.sort((a, b) =>
          Number(b.endsWith(".manifest.json")) -
          Number(a.endsWith(".manifest.json"))
        );
        for (const key of keys) await store.delete(key);
      }
      done.run(prefix);
      cleared++;
    } catch (error) {
      logger?.warn("map.blobs.collect_failed", {
        errorName: error instanceof Error ? error.name : "unknown",
      });
    }
  }
  return cleared;
}
