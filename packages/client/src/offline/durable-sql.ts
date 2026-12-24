// SQLite backend of the durable store (shells, 05 §4.6.2): `bridge.store`.
// The bridge has no schema of its own, so this creates one key-value table.
// Ranges use SQLite's default binary collation.
import type { JetlagBridge } from "@jetlag/bridge";
import {
  copy,
  type Durable,
  type DurableEntry,
  type DurableOp,
  type JsonValue,
} from "./durable.ts";

export type SqlStore = Pick<JetlagBridge["store"], "exec" | "tx">;

const HIGH = "￿";

export async function sqlDurable(store: SqlStore): Promise<Durable> {
  await store.exec(
    "CREATE TABLE IF NOT EXISTS kv (tbl TEXT NOT NULL, k TEXT NOT NULL, v TEXT NOT NULL, PRIMARY KEY (tbl, k)) WITHOUT ROWID",
    [],
  );
  return {
    async get(table, key) {
      const { rows } = await store.exec(
        "SELECT v FROM kv WHERE tbl = ? AND k = ?",
        [table, key],
      );
      const v = rows[0]?.["v"];
      return typeof v === "string" ? (JSON.parse(v) as JsonValue) : undefined;
    },
    async list(table, prefix = "") {
      const { rows } = await store.exec(
        "SELECT k, v FROM kv WHERE tbl = ? AND k >= ? AND k < ? ORDER BY k",
        [table, prefix, prefix + HIGH],
      );
      return rows.map((row): DurableEntry => ({
        key: String(row["k"]),
        value: JSON.parse(String(row["v"])) as JsonValue,
      }));
    },
    async commit(ops: readonly DurableOp[]) {
      if (ops.length === 0) return;
      await store.tx(ops.map((op) => {
        if (op.op === "put") {
          return {
            sql: "INSERT OR REPLACE INTO kv (tbl, k, v) VALUES (?, ?, ?)",
            params: [op.table, op.key, JSON.stringify(copy(op.value))],
          };
        }
        if (op.op === "del") {
          return {
            sql: "DELETE FROM kv WHERE tbl = ? AND k = ?",
            params: [op.table, op.key],
          };
        }
        return {
          sql: "DELETE FROM kv WHERE tbl = ? AND k >= ? AND k < ?",
          params: [op.table, op.prefix, op.prefix + HIGH],
        };
      }));
    },
    // The database is in app data, which the OS does not evict.
    persistent: () => Promise.resolve(true),
    close: () => {},
  };
}
