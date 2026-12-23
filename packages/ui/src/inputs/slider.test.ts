import { expect, test } from "vitest";
import { percent, snap, stepBy } from "./slider.ts";

test("values snap to the step grid and stay in range", () => {
  expect(snap(7, 0, 100, 5)).toBe(5);
  expect(snap(8, 0, 100, 5)).toBe(10);
  expect(snap(-4, 0, 100, 5)).toBe(0);
  expect(snap(130, 0, 100, 5)).toBe(100);
  // The grid starts at min.
  expect(snap(4, 1, 10, 3)).toBe(4);
  expect(snap(Number.NaN, 2, 10, 1)).toBe(2);
});

test("decimal steps have no float dust", () => {
  expect(snap(0.30000000000000004, 0, 1, 0.1)).toBe(0.3);
  expect(stepBy(0.2, 1, 0, 1, 0.1)).toBe(0.3);
});

test("steps stop at the ends", () => {
  expect(stepBy(10, 1, 0, 10, 2)).toBe(10);
  expect(stepBy(0, -1, 0, 10, 2)).toBe(0);
  expect(stepBy(4, 1, 0, 10, 2)).toBe(6);
  expect(stepBy(4, -1, 0, 10, 2)).toBe(2);
});

test("a zero step counts as one", () => {
  expect(stepBy(4, 1, 0, 10, 0)).toBe(5);
});

test("percent is clamped, and an empty range is zero", () => {
  expect(percent(5, 0, 10)).toBe(50);
  expect(percent(-5, 0, 10)).toBe(0);
  expect(percent(50, 0, 10)).toBe(100);
  expect(percent(1, 3, 3)).toBe(0);
});
