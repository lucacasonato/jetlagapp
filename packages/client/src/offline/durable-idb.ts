// IndexedDB backend of the durable store (web, 05 §4.6.2). One object store
// per table, string keys, JSON values. `storage.persist()` is asked for once
// so the browser does not evict the outbox.
import {
  copy,
  type Durable,
  type DurableEntry,
  type DurableOp,
  type JsonValue,
  TABLE,
} from "./durable.ts";

// Only what is used here, so that the file type-checks without DOM libraries.
interface Req<T> {
  result: T;
  error: unknown;
  onsuccess: (() => void) | null;
  onerror: (() => void) | null;
}
interface OpenReq extends Req<Db> {
  onupgradeneeded: (() => void) | null;
}
interface Cursor {
  key: string;
  value: JsonValue;
  continue(): void;
}
interface Range {
  readonly __range: never;
}
interface ObjectStore {
  get(key: string): Req<JsonValue | undefined>;
  put(value: JsonValue, key: string): Req<unknown>;
  delete(key: string | Range): Req<unknown>;
  openCursor(range?: Range): Req<Cursor | null>;
}
interface Tx {
  error: unknown;
  oncomplete: (() => void) | null;
  onerror: (() => void) | null;
  onabort: (() => void) | null;
  objectStore(name: string): ObjectStore;
  abort(): void;
}
interface Db {
  objectStoreNames: { contains(name: string): boolean };
  createObjectStore(name: string): unknown;
  transaction(names: string | string[], mode: "readonly" | "readwrite"): Tx;
  close(): void;
}
export interface IdbFactory {
  open(name: string, version?: number): OpenReq;
}
interface KeyRangeStatic {
  bound(lower: string, upper: string): Range;
}
export interface IdbEnv {
  indexedDB: IdbFactory;
  IDBKeyRange: KeyRangeStatic;
  /** `navigator.storage`, when the browser has it. */
  storage?: { persist?(): Promise<boolean>; persisted?(): Promise<boolean> };
}

const VERSION = 1;
/** Sorts after every character that keys use. */
const HIGH = "￿";

function request<T>(req: Req<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function done(tx: Tx): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error("aborted"));
  });
}

export function idbEnvFromGlobal(): IdbEnv {
  const g = globalThis as unknown as {
    indexedDB?: IdbFactory;
    IDBKeyRange?: KeyRangeStatic;
    navigator?: { storage?: IdbEnv["storage"] };
  };
  if (g.indexedDB === undefined || g.IDBKeyRange === undefined) {
    throw new Error("IndexedDB is not available");
  }
  return {
    indexedDB: g.indexedDB,
    IDBKeyRange: g.IDBKeyRange,
    ...(g.navigator?.storage === undefined
      ? {}
      : { storage: g.navigator.storage }),
  };
}

export async function idbDurable(
  name = "jetlag",
  env: IdbEnv = idbEnvFromGlobal(),
): Promise<Durable> {
  const opening = env.indexedDB.open(name, VERSION);
  opening.onupgradeneeded = () => {
    const db = opening.result;
    for (const table of Object.values(TABLE)) {
      if (!db.objectStoreNames.contains(table)) db.createObjectStore(table);
    }
  };
  const db = await request(opening);
  let persisted: Promise<boolean> | undefined;

  const prefixRange = (prefix: string) =>
    env.IDBKeyRange.bound(prefix, prefix + HIGH);

  return {
    async get(table, key) {
      const tx = db.transaction(table, "readonly");
      const value = await request(tx.objectStore(table).get(key));
      return value === undefined ? undefined : copy(value);
    },
    async list(table, prefix = "") {
      const tx = db.transaction(table, "readonly");
      const cursor = tx.objectStore(table).openCursor(
        prefix === "" ? undefined : prefixRange(prefix),
      );
      const entries: DurableEntry[] = [];
      for (;;) {
        const at = await request(cursor);
        if (at === null) return entries;
        entries.push({ key: at.key, value: copy(at.value) });
        // The same request reports the next entry.
        at.continue();
      }
    },
    async commit(ops: readonly DurableOp[]) {
      if (ops.length === 0) return;
      const tables = [...new Set(ops.map((o) => o.table))];
      const tx = db.transaction(tables, "readwrite");
      const finished = done(tx);
      try {
        for (const op of ops) {
          const store = tx.objectStore(op.table);
          if (op.op === "put") store.put(copy(op.value), op.key);
          else if (op.op === "del") store.delete(op.key);
          else store.delete(prefixRange(op.prefix));
        }
      } catch (error) {
        tx.abort();
        await finished.catch(() => {});
        throw error;
      }
      await finished;
    },
    persistent() {
      persisted ??= (async () => {
        const storage = env.storage;
        if (storage?.persist === undefined) return false;
        try {
          if (await storage.persisted?.()) return true;
          return await storage.persist();
        } catch {
          return false;
        }
      })();
      return persisted;
    },
    close: () => db.close(),
  };
}
