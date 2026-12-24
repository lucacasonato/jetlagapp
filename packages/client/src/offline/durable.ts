// The durable store (05 §4.6.2): a small key-value store with named tables,
// atomic batches and ordered prefix reads. The outbox, cursors, cached events
// and the clock offset live in it. Three backends implement it: memory (tests),
// IndexedDB (web) and the bridge's SQLite (shells).
//
// Values are JSON. Times inside them are RFC 9557 strings.

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue };

export type DurableOp =
  | {
    op: "put";
    table: string;
    key: string;
    value: JsonValue;
  }
  | { op: "del"; table: string; key: string }
  /** Removes every key of `table` that starts with `prefix`. */
  | { op: "delPrefix"; table: string; prefix: string };

export interface DurableEntry {
  key: string;
  value: JsonValue;
}

export interface Durable {
  get(table: string, key: string): Promise<JsonValue | undefined>;
  /** Entries whose key starts with `prefix`, in key order. */
  list(table: string, prefix?: string): Promise<DurableEntry[]>;
  /** All of `ops` or none of them. */
  commit(ops: readonly DurableOp[]): Promise<void>;
  /** True when the platform promises not to evict this data. */
  persistent(): Promise<boolean>;
  close(): void;
}

/** The table names. */
export const TABLE = {
  outbox: "outbox",
  cursor: "cursor",
  event: "event",
  view: "view",
  meta: "meta",
} as const;

/** One key from parts. Parts are escaped so that `/` only ever separates. */
export function keyOf(...parts: (string | number)[]): string {
  return parts.map((p) =>
    typeof p === "number" ? String(p).padStart(10, "0") : encodeURIComponent(p)
  ).join("/");
}

/** The prefix that selects every key that starts with `parts`. */
export function prefixOf(...parts: (string | number)[]): string {
  return keyOf(...parts) + "/";
}

/** Values are copied on the way in and out so that callers cannot alias them. */
export function copy<T extends JsonValue>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export function memoryDurable(options: { persistent?: boolean } = {}): Durable {
  const tables = new Map<string, Map<string, JsonValue>>();
  const table = (name: string) => {
    let t = tables.get(name);
    if (t === undefined) tables.set(name, t = new Map());
    return t;
  };
  return {
    get: (name, key) => {
      const value = table(name).get(key);
      return Promise.resolve(value === undefined ? undefined : copy(value));
    },
    list: (name, prefix = "") =>
      Promise.resolve(
        [...table(name)]
          .filter(([key]) => key.startsWith(prefix))
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
          .map(([key, value]) => ({ key, value: copy(value) })),
      ),
    commit: (ops) => {
      try {
        // Copy first, so a value that cannot be stored changes nothing.
        const staged = ops.map((op) =>
          op.op === "put" ? { ...op, value: copy(op.value) } : op
        );
        for (const op of staged) {
          const t = table(op.table);
          if (op.op === "put") t.set(op.key, op.value);
          else if (op.op === "del") t.delete(op.key);
          else {
            for (const key of [...t.keys()]) {
              if (key.startsWith(op.prefix)) t.delete(key);
            }
          }
        }
        return Promise.resolve();
      } catch (error) {
        return Promise.reject(error);
      }
    },
    persistent: () => Promise.resolve(options.persistent ?? true),
    close: () => {},
  };
}
