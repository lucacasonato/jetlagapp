import { afterEach, expect, test, vi } from "vitest";
import {
  clearGhosts,
  findGhost,
  ghostKey,
  markPopArrival,
  storeGhost,
  takePopArrival,
} from "./ghosts.ts";

const ghost = (scroll = 0) => ({ node: {} as HTMLElement, scroll });

afterEach(() => {
  clearGhosts();
  takePopArrival();
  vi.useRealTimers();
});

test("a key ignores the query, the hash and a trailing slash", () => {
  expect(ghostKey("/games/a?tab=1#x")).toBe("/games/a");
  expect(ghostKey("/games/a/")).toBe("/games/a");
  expect(ghostKey("/")).toBe("/");
  expect(ghostKey("/rooms/a b")).toBe(ghostKey("/rooms/a%20b"));
});

test("a ghost is found by its path and replaced by a newer one", () => {
  storeGhost("/a", ghost(10));
  expect(findGhost("/a/")?.scroll).toBe(10);
  storeGhost("/a", ghost(20));
  expect(findGhost("/a")?.scroll).toBe(20);
  expect(findGhost("/b")).toBeUndefined();
});

test("only the latest ghosts are kept", () => {
  for (let i = 0; i < 10; i++) storeGhost(`/s${i}`, ghost(i));
  expect(findGhost("/s0")).toBeUndefined();
  expect(findGhost("/s1")).toBeUndefined();
  expect(findGhost("/s2")?.scroll).toBe(2);
  expect(findGhost("/s9")?.scroll).toBe(9);
});

test("a pop arrival is taken once and expires", () => {
  vi.useFakeTimers();
  expect(takePopArrival()).toBe(false);
  markPopArrival();
  expect(takePopArrival()).toBe(true);
  expect(takePopArrival()).toBe(false);
  markPopArrival();
  vi.advanceTimersByTime(2500);
  expect(takePopArrival()).toBe(false);
});
