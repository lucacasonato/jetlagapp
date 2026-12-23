import { backup, DatabaseSync } from "node:sqlite";

/**
 * Copies `source` to `destination` as one consistent, compact file with
 * `VACUUM INTO` (05 §3.1). Deno turns off ATTACH, and so `VACUUM INTO`, for
 * processes that run without `--allow-all` ("too many attached databases").
 * Then this falls back to SQLite's online backup, which is consistent but not
 * compacted. The deployed binary is compiled with `-A`, so it takes the
 * `VACUUM INTO` path.
 */
export async function snapshotDatabase(
  source: string,
  destination: string,
): Promise<"vacuum" | "backup"> {
  const db = new DatabaseSync(source, { readOnly: true });
  try {
    try {
      db.exec(`VACUUM INTO '${destination.replaceAll("'", "''")}'`);
      return "vacuum";
    } catch (error) {
      if (!/too many attached databases/.test(String(error))) throw error;
      await Deno.remove(destination).catch(() => {});
      await backup(db, destination);
      return "backup";
    }
  } finally {
    db.close();
  }
}
