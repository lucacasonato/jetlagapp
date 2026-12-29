import { expect, test } from "vitest";
import {
  DOTS,
  dots,
  pageDistance,
  pageOffset,
  pageOutcome,
  pageRest,
} from "./pager.ts";

const W = 400;

test("with a neighbour on that side the pictures follow the finger", () => {
  expect(pageOffset(120, W, true, false)).toBe(120);
  expect(pageOffset(-120, W, false, true)).toBe(-120);
});

test("past the end they rubber-band: they follow less, and never a whole page", () => {
  const a = pageOffset(100, W, false, true);
  const b = pageOffset(200, W, false, true);
  expect(a).toBeGreaterThan(0);
  expect(a).toBeLessThan(100);
  expect(b).toBeGreaterThan(a);
  expect(b).toBeLessThan(200);
  expect(pageOffset(100000, W, false, true)).toBeLessThan(W);
  // And mirrored.
  expect(pageOffset(-200, W, true, false)).toBeCloseTo(-b);
});

test("a swipe settles on the neighbour when it went far enough", () => {
  expect(pageDistance(W)).toBe(100);
  // Swiping right reveals the item on the left.
  expect(pageOutcome(150, 0, W, true, true)).toBe(-1);
  expect(pageOutcome(-150, 0, W, true, true)).toBe(1);
});

test("a short, slow swipe springs back", () => {
  expect(pageOutcome(40, 0.1, W, true, true)).toBe(0);
  expect(pageOutcome(-40, -0.1, W, true, true)).toBe(0);
});

test("a flick settles even when short", () => {
  expect(pageOutcome(40, 1, W, true, true)).toBe(-1);
  expect(pageOutcome(-40, -1, W, true, true)).toBe(1);
});

test("a flick against the drag, or a twitch, is not a page", () => {
  expect(pageOutcome(40, -1, W, true, true)).toBe(0);
  expect(pageOutcome(4, 3, W, true, true)).toBe(0);
});

test("at the ends there is nothing to settle on", () => {
  expect(pageOutcome(300, 2, W, false, true)).toBe(0);
  expect(pageOutcome(-300, -2, W, true, false)).toBe(0);
});

test("a narrow stage still asks for a real swipe", () => {
  expect(pageDistance(100)).toBe(60);
});

test("the pictures rest one page over once they have settled", () => {
  expect(pageRest(1, W)).toBe(-W);
  expect(pageRest(-1, W)).toBe(W);
  expect(pageRest(0, W)).toBe(0);
});

test("a short set has a dot for each, all full, one active", () => {
  const list = dots(1, 3);
  expect(list.map((d) => d.index)).toEqual([0, 1, 2]);
  expect(list.map((d) => d.active)).toEqual([false, true, false]);
  expect(list.every((d) => d.scale === 1)).toBe(true);
  expect(dots(0, 5)).toHaveLength(5);
});

test("no items, no dots", () => {
  expect(dots(0, 0)).toEqual([]);
});

test("a long set shows five dots around the current item", () => {
  const list = dots(5, 12);
  expect(list).toHaveLength(DOTS);
  expect(list.map((d) => d.index)).toEqual([3, 4, 5, 6, 7]);
  expect(list.find((d) => d.active)?.index).toBe(5);
});

test("the dots that say there is more are smaller", () => {
  expect(dots(5, 12).map((d) => d.scale)).toEqual([0.5, 0.75, 1, 0.75, 0.5]);
});

test("at the start only the far side shrinks", () => {
  const list = dots(0, 12);
  expect(list.map((d) => d.index)).toEqual([0, 1, 2, 3, 4]);
  expect(list.map((d) => d.scale)).toEqual([1, 1, 1, 0.75, 0.5]);
  expect(list[0]?.active).toBe(true);
});

test("at the end only the near side shrinks", () => {
  const list = dots(11, 12);
  expect(list.map((d) => d.index)).toEqual([7, 8, 9, 10, 11]);
  expect(list.map((d) => d.scale)).toEqual([0.5, 0.75, 1, 1, 1]);
  expect(list.at(-1)?.active).toBe(true);
});

test("an index out of range is the nearest end", () => {
  expect(dots(99, 12).find((d) => d.active)?.index).toBe(11);
  expect(dots(-3, 12).find((d) => d.active)?.index).toBe(0);
});

test("the window slides one item at a time", () => {
  const starts = [2, 3, 4, 5, 6].map((i) => dots(i, 12)[0]?.index);
  expect(starts).toEqual([0, 1, 2, 3, 4]);
});
