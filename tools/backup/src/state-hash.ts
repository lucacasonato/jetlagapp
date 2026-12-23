import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

export interface StateHash {
  /** Hex SHA-256 over the schema and every row of every table. */
  hash: string;
  /** `PRAGMA user_version`. */
  userVersion: number;
  /** Row counts, for the drill report. Never part of a manifest. */
  tables: Record<string, number>;
}

/** Tables that belong to SQLite or Litestream, not to the application. */
function isInternal(name: string): boolean {
  return (name.startsWith("sqlite_") && name !== "sqlite_sequence") ||
    name.startsWith("_litestream");
}

const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;

/** A canonical, typed encoding of one cell. */
function cell(value: unknown): string {
  if (value === null) return "n";
  if (typeof value === "bigint") return `i${value}`;
  if (typeof value === "number") return `r${Object.is(value, -0) ? 0 : value}`;
  if (typeof value === "string") return `t${JSON.stringify(value)}`;
  if (value instanceof Uint8Array) {
    return `b${Buffer.from(value).toString("hex")}`;
  }
  throw new Error(`Unsupported SQLite value: ${typeof value}`);
}

/**
 * Hashes the logical content of an open database: its schema, `user_version`
 * and every row, with rows sorted by all columns. Two databases have the same
 * hash when they hold the same data, even if their pages, rowids, free lists
 * or WAL state differ. That is what a restore or `VACUUM INTO` must preserve,
 * and a byte hash of the file can't tell us.
 */
export function stateHashOf(db: DatabaseSync): StateHash {
  const hash = createHash("sha256");
  const tables: Record<string, number> = {};

  const schema = db.prepare(
    "SELECT type, name, tbl_name, sql FROM sqlite_schema " +
      "WHERE sql IS NOT NULL ORDER BY type, name",
  ).all() as { type: string; name: string; tbl_name: string; sql: string }[];
  for (const entry of schema) {
    if (isInternal(entry.name) || isInternal(entry.tbl_name)) continue;
    hash.update(`schema ${entry.type} ${entry.name} ${entry.sql}\n`);
  }

  const userVersion = Number(
    (db.prepare("PRAGMA user_version").get() as { user_version: number })
      .user_version,
  );
  hash.update(`user_version ${userVersion}\n`);

  const names = (db.prepare(
    "SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name",
  ).all() as { name: string }[]).map((row) => row.name).filter((name) =>
    !isInternal(name)
  );

  for (const name of names) {
    const columns = db.prepare(`SELECT * FROM ${quote(name)} LIMIT 0`)
      .columns().map((column) => column.name);
    const order = columns.map((_, index) => index + 1).join(", ");
    const select = db.prepare(
      `SELECT * FROM ${quote(name)} ORDER BY ${order}`,
    );
    select.setReadBigInts(true);
    hash.update(`table ${name}\n`);
    let count = 0;
    for (const row of select.iterate() as Iterable<Record<string, unknown>>) {
      hash.update(columns.map((column) => cell(row[column])).join("|") + "\n");
      count++;
    }
    tables[name] = count;
  }

  return { hash: hash.digest("hex"), userVersion, tables };
}

/** Opens `path` read-only and hashes it. */
export function stateHash(path: string): StateHash {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return stateHashOf(db);
  } finally {
    db.close();
  }
}
