import { indexedDB } from "fake-indexeddb";
import { expect, test } from "vitest";
import {
  BLOB_CACHE_PREFIX,
  BlobCache,
  type BlobCacheFactory,
  deleteBlobCaches,
} from "./blob-cache.ts";

const idb = indexedDB as unknown as BlobCacheFactory;
let counter = 0;
const name = () => `${BLOB_CACHE_PREFIX}test-${counter++}`;
const bytes = (n: number, fill = 1) =>
  new Blob([new Uint8Array(n).fill(fill)], { type: "image/jpeg" });

test("a file comes back after the cache is opened again", async () => {
  const db = name();
  const first = await BlobCache.open({ name: db, idb, limitBytes: 1000 });
  await first.put("med_a/1024.jpg", bytes(100, 7));
  first.close();
  const second = await BlobCache.open({ name: db, idb, limitBytes: 1000 });
  expect(second.keys("med_a/")).toEqual(["med_a/1024.jpg"]);
  expect(second.bytes).toBe(100);
  const blob = await second.get("med_a/1024.jpg");
  expect(blob?.size).toBe(100);
  expect(blob?.type).toBe("image/jpeg");
  expect(await second.get("med_a/other")).toBeUndefined();
});

test("the least recently used file goes first when the limit is passed", async () => {
  const cache = await BlobCache.open({ name: name(), idb, limitBytes: 300 });
  await cache.put("a", bytes(100));
  await cache.put("b", bytes(100));
  await cache.put("c", bytes(100));
  // `a` is used again, so `b` is the oldest.
  await cache.get("a");
  await cache.put("d", bytes(100));
  expect(cache.keys().sort()).toEqual(["a", "c", "d"]);
  expect(cache.bytes).toBe(300);
  expect(await cache.get("b")).toBeUndefined();
});

test("replacing a file counts its new size only, and a file past the limit is not kept", async () => {
  const cache = await BlobCache.open({ name: name(), idb, limitBytes: 300 });
  await cache.put("a", bytes(200));
  await cache.put("a", bytes(250));
  expect(cache.bytes).toBe(250);
  await cache.put("huge", bytes(301));
  expect(cache.has("huge")).toBe(false);
  expect(cache.has("a")).toBe(true);
});

test("the order of use survives a reopen", async () => {
  const db = name();
  const first = await BlobCache.open({ name: db, idb, limitBytes: 200 });
  await first.put("a", bytes(100));
  await first.put("b", bytes(100));
  await first.get("a");
  // The touch is written in the background: a put after it queues behind it.
  await first.put("c", bytes(100));
  first.close();
  const second = await BlobCache.open({ name: db, idb, limitBytes: 200 });
  expect(second.keys().sort()).toEqual(["a", "c"]);
});

test("clear empties the cache, and a deletion removes every account's", async () => {
  const one = name();
  const two = name();
  const a = await BlobCache.open({ name: one, idb, limitBytes: 1000 });
  const b = await BlobCache.open({ name: two, idb, limitBytes: 1000 });
  await a.put("x", bytes(10));
  await b.put("y", bytes(10));
  await a.clear();
  expect(a.keys()).toEqual([]);
  expect(a.bytes).toBe(0);
  await deleteBlobCaches(idb, [one, two]);
  const again = await BlobCache.open({ name: two, idb, limitBytes: 1000 });
  expect(again.keys()).toEqual([]);
});
