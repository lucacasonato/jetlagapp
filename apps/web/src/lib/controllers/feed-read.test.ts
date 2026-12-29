import { expect, test } from "vitest";
import { effectiveRead, readThrough, unreadAtVisit } from "./feed-read.ts";

const numbers = new Map([["m1", 1], ["m2", 2], ["m3", 3]]);
const numberOf = (id: string) => numbers.get(id);

test("the last message at or above the item seen is the read marker", () => {
  const ids = ["m1", "day", "m2", "line", "m3", "card"];
  expect(readThrough(ids, "m3", numberOf)).toEqual({ id: "m3", n: 3 });
  expect(readThrough(ids, "card", numberOf)).toEqual({ id: "m3", n: 3 });
  expect(readThrough(ids, "line", numberOf)).toEqual({ id: "m2", n: 2 });
  expect(readThrough(ids, "day", numberOf)).toEqual({ id: "m1", n: 1 });
});

test("nothing above the item seen is a message, or the item is not in the list", () => {
  expect(readThrough(["day", "m1"], "day", numberOf)).toBeUndefined();
  expect(readThrough(["m1"], "gone", numberOf)).toBeUndefined();
  expect(readThrough([], "m1", numberOf)).toBeUndefined();
});

test("the later of the server's marker and this device's counts as read", () => {
  expect(effectiveRead(2, undefined)).toBe(2);
  expect(effectiveRead(2, { n: 5 })).toBe(5);
  expect(effectiveRead(7, { n: 5 })).toBe(7);
});

test("a message is new to a visit when it came after what was read at its start", () => {
  expect(unreadAtVisit(3, 2)).toBe(true);
  expect(unreadAtVisit(2, 2)).toBe(false);
  expect(unreadAtVisit(1, 2)).toBe(false);
  expect(unreadAtVisit(undefined, 2)).toBe(true);
  expect(unreadAtVisit(1, undefined)).toBe(true);
});
