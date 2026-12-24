import { expect, test } from "vitest";
import {
  celebrationPlan,
  COUNT_UP_MAX_MS,
  COUNT_UP_MIN_MS,
  countUpMs,
  countUpValue,
  easeOut,
  SLAM_MS,
} from "./celebration.ts";

const hms = (h: number, m: number, s: number) =>
  Temporal.Duration.from({ hours: h, minutes: m, seconds: s });

test("a count-up takes 600 to 900 ms, longer for a longer total", () => {
  expect(countUpMs(hms(0, 0, 0))).toBe(COUNT_UP_MIN_MS);
  expect(countUpMs(hms(0, 30, 0))).toBeGreaterThan(COUNT_UP_MIN_MS);
  expect(countUpMs(hms(4, 41, 30))).toBe(COUNT_UP_MAX_MS);
  expect(countUpMs(hms(40, 0, 0))).toBe(COUNT_UP_MAX_MS);
});

test("the digits roll from zero to the total and end exactly on it", () => {
  const total = hms(4, 41, 30);
  expect(countUpValue(total, 0).toString()).toBe("PT0S");
  expect(countUpValue(total, 1).toString()).toBe("PT4H41M30S");
  expect(countUpValue(total, 5).toString()).toBe("PT4H41M30S");
  const half = countUpValue(total, 0.5).total({ unit: "seconds" });
  expect(half).toBe(Math.floor(total.total({ unit: "seconds" }) / 2));
});

test("ease out is fast first and ends at one", () => {
  expect(easeOut(0)).toBe(0);
  expect(easeOut(1)).toBe(1);
  expect(easeOut(0.5)).toBeGreaterThan(0.5);
});

test("rows cut in one after another, then the total counts", () => {
  const plan = celebrationPlan(10, hms(2, 0, 0), false);
  expect(plan.rowDelays).toHaveLength(10);
  expect(plan.rowDelays[0]).toBeGreaterThan(SLAM_MS);
  expect([...plan.rowDelays].sort((a, b) => a - b)).toEqual(plan.rowDelays);
  expect(plan.countStartMs).toBeGreaterThan(plan.rowDelays.at(-1)!);
  expect(plan.doneMs).toBeGreaterThan(plan.countStartMs);
});

test("many rows still finish within about a second and a half", () => {
  const plan = celebrationPlan(40, hms(2, 0, 0), false);
  expect(plan.countStartMs).toBeLessThanOrEqual(SLAM_MS + 1200 + 5);
});

test("with reduced motion everything is there at once", () => {
  const plan = celebrationPlan(10, hms(2, 0, 0), true);
  expect(plan.rowDelays.every((d) => d === 0)).toBe(true);
  expect(plan.countStartMs).toBe(0);
  expect(plan.doneMs).toBe(0);
});
