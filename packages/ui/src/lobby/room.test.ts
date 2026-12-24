import { expect, test } from "vitest";
import { runStatus } from "./room.ts";

test("runs before the current one are done, the one after is next", () => {
  const statuses = [0, 1, 2, 3, 4].map((index) => runStatus(index, 2));
  expect(statuses).toEqual(["done", "done", "current", "next", "upcoming"]);
});

test("before the game starts the first run is next", () => {
  expect([0, 1, 2].map((index) => runStatus(index, -1))).toEqual([
    "next",
    "upcoming",
    "upcoming",
  ]);
});

test("after the last run everything is done", () => {
  expect([0, 1, 2].map((index) => runStatus(index, 3))).toEqual([
    "done",
    "done",
    "done",
  ]);
});
