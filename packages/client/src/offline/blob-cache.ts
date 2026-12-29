// A bounded store of files on this device, by key (CLI-05, 03 §9.6): the
// pictures of the feed, kept so that a media address that has expired, or no
// connection at all, does not lose a picture the person has seen. It lives in
// IndexedDB, which the browsers and both shells' web views have; the service
// worker's Cache Storage is not in the shells' web views (a Capacitor page is
// not served from a scope a worker can control), so a store the page owns is
// the one place that works on every platform.
//
// The least recently used files go first when the total passes the limit.
// What each file weighs and when it was last used is kept in memory, loaded
// when the cache opens, so no listing or eviction reads a file.

// Only what is used here, so that the file type-checks without DOM libraries.
interface Req<T> {
  result: T;
  error: unknown;
  onsuccess: (() => void) | null;
  onerror: (() => void) | null;
}
interface OpenReq extends Req<Db> {
  onupgradeneeded: (() => void) | null;
  onblocked: (() => void) | null;
}
interface Cursor {
  key: string;
  value: Entry;
  continue(): void;
}
interface Store {
  get(key: string): Req<unknown>;
  put(value: unknown, key: string): Req<unknown>;
  delete(key: string): Req<unknown>;
  clear(): Req<unknown>;
  openCursor(): Req<Cursor | null>;
}
interface Tx {
  error: unknown;
  oncomplete: (() => void) | null;
  onerror: (() => void) | null;
  onabort: (() => void) | null;
  objectStore(name: string): Store;
}
interface Db {
  objectStoreNames: { contains(name: string): boolean };
  createObjectStore(name: string): unknown;
  transaction(names: string[], mode: "readonly" | "readwrite"): Tx;
  close(): void;
  onversionchange: (() => void) | null;
}
export interface BlobCacheFactory {
  open(name: string, version?: number): OpenReq;
  deleteDatabase(name: string): Req<unknown>;
  databases?(): Promise<readonly { name?: string | undefined }[]>;
}

interface Entry {
  readonly bytes: number;
  /** A counter, not a time: it only orders uses. */
  readonly at: number;
}

const BLOBS = "blobs";
const META = "meta";
const VERSION = 1;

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

export interface BlobCacheOptions {
  /** The database's name: one per account, so accounts never share files. */
  name: string;
  idb: BlobCacheFactory;
  /** The most bytes the files may weigh in all. */
  limitBytes: number;
}

export class BlobCache {
  readonly #db: Db;
  readonly #limit: number;
  readonly #entries: Map<string, Entry>;
  #total: number;
  #tick: number;
  /** Writes go one at a time, so the sums in memory stay true. */
  #queue: Promise<unknown> = Promise.resolve();

  private constructor(
    db: Db,
    limit: number,
    entries: Map<string, Entry>,
  ) {
    this.#db = db;
    this.#limit = limit;
    this.#entries = entries;
    this.#total = 0;
    this.#tick = 0;
    for (const entry of entries.values()) {
      this.#total += entry.bytes;
      this.#tick = Math.max(this.#tick, entry.at);
    }
  }

  static async open(options: BlobCacheOptions): Promise<BlobCache> {
    const opening = options.idb.open(options.name, VERSION);
    opening.onupgradeneeded = () => {
      const db = opening.result;
      if (!db.objectStoreNames.contains(BLOBS)) db.createObjectStore(BLOBS);
      if (!db.objectStoreNames.contains(META)) db.createObjectStore(META);
    };
    const db = await request(opening);
    // Another tab deleting the database (a sign-out) must not wait for us.
    db.onversionchange = () => db.close();
    const entries = new Map<string, Entry>();
    try {
      const tx = db.transaction([META], "readonly");
      const cursor = tx.objectStore(META).openCursor();
      for (;;) {
        const at = await request(cursor);
        if (at === null) break;
        entries.set(at.key, at.value);
        at.continue();
      }
    } catch (error) {
      db.close();
      throw error;
    }
    return new BlobCache(db, options.limitBytes, entries);
  }

  /** The keys that start with `prefix`. */
  keys(prefix = ""): string[] {
    return [...this.#entries.keys()].filter((k) => k.startsWith(prefix));
  }

  has(key: string): boolean {
    return this.#entries.has(key);
  }

  /** What the files weigh in all. */
  get bytes(): number {
    return this.#total;
  }

  /** The file, which counts as used now. `undefined` if it is not here. */
  async get(key: string): Promise<Blob | undefined> {
    if (!this.#entries.has(key)) return undefined;
    const tx = this.#db.transaction([BLOBS], "readonly");
    const value = await request(tx.objectStore(BLOBS).get(key));
    if (!(value instanceof Blob)) return undefined;
    this.#touch(key);
    return value;
  }

  #touch(key: string): void {
    const entry = this.#entries.get(key);
    if (entry === undefined) return;
    const used = { bytes: entry.bytes, at: ++this.#tick };
    this.#entries.set(key, used);
    // Whether this is written matters little: it only orders the eviction.
    void this.#enqueue(async () => {
      const tx = this.#db.transaction([META], "readwrite");
      tx.objectStore(META).put(used, key);
      await done(tx);
    }).catch(() => {});
  }

  /**
   * Keeps the file, and removes the least recently used until the total is
   * within the limit. A file larger than the limit is not kept.
   */
  put(key: string, blob: Blob): Promise<void> {
    if (blob.size > this.#limit) return Promise.resolve();
    return this.#enqueue(async () => {
      const before = this.#entries.get(key)?.bytes ?? 0;
      let total = this.#total - before + blob.size;
      const evict: string[] = [];
      if (total > this.#limit) {
        const oldest = [...this.#entries].filter(([k]) => k !== key)
          .sort((a, b) => a[1].at - b[1].at);
        for (const [k, entry] of oldest) {
          if (total <= this.#limit) break;
          evict.push(k);
          total -= entry.bytes;
        }
      }
      const entry = { bytes: blob.size, at: ++this.#tick };
      const tx = this.#db.transaction([BLOBS, META], "readwrite");
      const blobs = tx.objectStore(BLOBS);
      const meta = tx.objectStore(META);
      blobs.put(blob, key);
      meta.put(entry, key);
      for (const k of evict) {
        blobs.delete(k);
        meta.delete(k);
      }
      await done(tx);
      this.#entries.set(key, entry);
      for (const k of evict) this.#entries.delete(k);
      this.#total = total;
    });
  }

  /** Removes every file. */
  clear(): Promise<void> {
    return this.#enqueue(async () => {
      const tx = this.#db.transaction([BLOBS, META], "readwrite");
      tx.objectStore(BLOBS).clear();
      tx.objectStore(META).clear();
      await done(tx);
      this.#entries.clear();
      this.#total = 0;
    });
  }

  close(): void {
    this.#db.close();
  }

  #enqueue<T>(work: () => Promise<T>): Promise<T> {
    const next = this.#queue.then(work, work);
    this.#queue = next.catch(() => {});
    return next;
  }
}

/** The databases of this prefix, which hold the cache of one account each. */
export const BLOB_CACHE_PREFIX = "jetlag-media-";

/**
 * Deletes the cache of every account on this device: a person who signs out
 * leaves none of their pictures behind. `names` are the databases the caller
 * knows of, for a browser that cannot list them.
 */
export async function deleteBlobCaches(
  idb: BlobCacheFactory,
  names: readonly string[] = [],
): Promise<void> {
  const found = new Set(names);
  try {
    for (const db of await idb.databases?.() ?? []) {
      if (db.name?.startsWith(BLOB_CACHE_PREFIX) === true) found.add(db.name);
    }
  } catch {
    // The names the caller gave are the ones to remove.
  }
  await Promise.all([...found].map((name) => request(idb.deleteDatabase(name))))
    .catch(() => {});
}
