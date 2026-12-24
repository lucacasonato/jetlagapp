import { DatabaseSync } from "node:sqlite";
import { IDBKeyRange, indexedDB } from "fake-indexeddb";
import { describe, expect, test } from "vitest";
import { idbDurable } from "./durable-idb.ts";
import { openDurable } from "./durable-open.ts";
import { sqlDurable, type SqlStore } from "./durable-sql.ts";
import {
  type Durable,
  type DurableOp,
  type JsonValue,
  keyOf,
  memoryDurable,
  prefixOf,
} from "./durable.ts";

/** `bridge.store` backed by node's SQLite, the engine the shells use. */
function sqliteStore(): SqlStore {
  const db = new DatabaseSync(":memory:");
  const rows = (sql: string, params: (string | number | null)[]) => {
    const statement = db.prepare(sql);
    if (/^\s*select/i.test(sql)) {
      return {
        rows: statement.all(...params) as Record<string, string | number>[],
        changes: 0,
        lastInsertRowid: null,
      };
    }
    const result = statement.run(...params);
    return {
      rows: [],
      changes: Number(result.changes),
      lastInsertRowid: null,
    };
  };
  return {
    exec: (sql, params) => Promise.resolve(rows(sql, params)),
    tx: (ops) => {
      db.exec("BEGIN");
      try {
        const out = ops.map((op) => rows(op.sql, op.params));
        db.exec("COMMIT");
        return Promise.resolve(out);
      } catch (error) {
        db.exec("ROLLBACK");
        return Promise.reject(error);
      }
    },
  };
}

let dbCounter = 0;
const backends: [string, () => Promise<Durable>][] = [
  ["memory", () => Promise.resolve(memoryDurable())],
  ["indexeddb", () =>
    idbDurable(`test-${dbCounter++}`, {
      indexedDB: indexedDB as never,
      IDBKeyRange: IDBKeyRange as never,
    })],
  ["sqlite", () => sqlDurable(sqliteStore())],
];

describe.each(backends)("durable store: %s", (_name, make) => {
  test("puts, gets and deletes", async () => {
    const d = await make();
    expect(await d.get("meta", "a")).toBeUndefined();
    await d.commit([{ op: "put", table: "meta", key: "a", value: { n: 1 } }]);
    expect(await d.get("meta", "a")).toEqual({ n: 1 });
    await d.commit([{ op: "del", table: "meta", key: "a" }]);
    expect(await d.get("meta", "a")).toBeUndefined();
  });

  test("lists a prefix in key order, and only that prefix", async () => {
    const d = await make();
    await d.commit([
      put("event", keyOf("g1", "s", 10), 10),
      put("event", keyOf("g1", "s", 2), 2),
      put("event", keyOf("g1", "s", 1), 1),
      put("event", keyOf("g1", "t", 1), 99),
      put("event", keyOf("g10", "s", 1), 100),
      put("event", keyOf("g2", "s", 1), 200),
    ]);
    const mine = await d.list("event", prefixOf("g1", "s"));
    expect(mine.map((e) => e.value)).toEqual([1, 2, 10]);
    const game = await d.list("event", prefixOf("g1"));
    expect(game.map((e) => e.value)).toEqual([1, 2, 10, 99]);
    expect((await d.list("event")).length).toBe(6);
  });

  test("a batch is all or nothing", async () => {
    const d = await make();
    await d.commit([put("meta", "keep", 1)]);
    await expect(d.commit([
      put("meta", "x", 1),
      // A value that cannot be stored aborts the batch.
      { op: "put", table: "meta", key: "y", value: undefined as never },
    ])).rejects.toBeDefined();
    expect(await d.get("meta", "x")).toBeUndefined();
    expect(await d.get("meta", "keep")).toBe(1);
  });

  test("deletes by prefix across keys, not across tables", async () => {
    const d = await make();
    await d.commit([
      put("event", keyOf("g1", "s", 1), 1),
      put("event", keyOf("g1", "s", 2), 2),
      put("event", keyOf("g2", "s", 1), 3),
      put("cursor", keyOf("g1", "s"), 4),
    ]);
    await d.commit([{
      op: "delPrefix",
      table: "event",
      prefix: prefixOf("g1"),
    }]);
    expect((await d.list("event")).map((e) => e.value)).toEqual([3]);
    expect((await d.list("cursor")).length).toBe(1);
  });

  test("keys with separators in the parts do not collide", async () => {
    const d = await make();
    await d.commit([
      put("meta", keyOf("a/b", "c"), 1),
      put("meta", keyOf("a", "b/c"), 2),
    ]);
    expect((await d.list("meta", prefixOf("a"))).map((e) => e.value)).toEqual([
      2,
    ]);
    expect(
      (await d.list("meta", prefixOf("a/b"))).map((e) => e.value),
    ).toEqual([1]);
  });

  test("reports persistence", async () => {
    const d = await make();
    expect(typeof await d.persistent()).toBe("boolean");
  });
});

describe("indexeddb persistence request", () => {
  test("asks the browser not to evict, once", async () => {
    let asked = 0;
    const d = await idbDurable(`test-${dbCounter++}`, {
      indexedDB: indexedDB as never,
      IDBKeyRange: IDBKeyRange as never,
      storage: {
        persisted: () => Promise.resolve(false),
        persist: () => {
          asked++;
          return Promise.resolve(true);
        },
      },
    });
    expect(await d.persistent()).toBe(true);
    expect(await d.persistent()).toBe(true);
    expect(asked).toBe(1);
  });

  test("best effort when the browser refuses or has no storage manager", async () => {
    const refusing = await idbDurable(`test-${dbCounter++}`, {
      indexedDB: indexedDB as never,
      IDBKeyRange: IDBKeyRange as never,
      storage: { persist: () => Promise.resolve(false) },
    });
    expect(await refusing.persistent()).toBe(false);
    const none = await idbDurable(`test-${dbCounter++}`, {
      indexedDB: indexedDB as never,
      IDBKeyRange: IDBKeyRange as never,
    });
    expect(await none.persistent()).toBe(false);
  });

  test("data survives closing and opening the database again", async () => {
    const name = `test-${dbCounter++}`;
    const env = {
      indexedDB: indexedDB as never,
      IDBKeyRange: IDBKeyRange as never,
    };
    const first = await idbDurable(name, env);
    await first.commit([put("outbox", "k", { queued: true })]);
    first.close();
    const second = await idbDurable(name, env);
    expect(await second.get("outbox", "k")).toEqual({ queued: true });
  });
});

function put(table: string, key: string, value: JsonValue): DurableOp {
  return { op: "put", table, key, value };
}

describe("picking the platform's store", () => {
  const env = {
    indexedDB: indexedDB as never,
    IDBKeyRange: IDBKeyRange as never,
  };

  test("a shell with the store capability uses the bridge's SQLite", async () => {
    const store = sqliteStore();
    let execs = 0;
    const counted: SqlStore = {
      exec: (sql, params) => (execs++, store.exec(sql, params)),
      tx: (ops) => store.tx(ops),
    };
    const d = await openDurable({
      bridge: { capabilities: new Set(["store.v1"]), store: counted as never },
      idb: env,
    });
    await d.commit([put("meta", "a", 1)]);
    expect(await d.get("meta", "a")).toBe(1);
    expect(execs).toBeGreaterThan(0);
  });

  test("the web, or a bridge without it, uses IndexedDB", async () => {
    const web = await openDurable({ name: `test-${dbCounter++}`, idb: env });
    await web.commit([put("meta", "a", 1)]);
    expect(await web.get("meta", "a")).toBe(1);
    const noStore = await openDurable({
      bridge: { capabilities: new Set(), store: undefined as never },
      name: `test-${dbCounter++}`,
      idb: env,
    });
    expect(await noStore.get("meta", "a")).toBeUndefined();
  });
});
