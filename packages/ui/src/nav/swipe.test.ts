import { expect, test } from "vitest";
import {
  alongDirection,
  decideRelease,
  inEdgeZone,
  isSettled,
  previewStyle,
  progressOf,
  springStep,
} from "./swipe.ts";

test("a fast flick decides, whatever the distance", () => {
  expect(decideRelease(10, 400, 0.8)).toBe("commit");
  expect(decideRelease(390, 400, -0.8)).toBe("cancel");
});

test("a slow release goes back past 40% of the width", () => {
  expect(decideRelease(159, 400, 0)).toBe("cancel");
  expect(decideRelease(160, 400, 0.1)).toBe("commit");
  expect(decideRelease(10, 0, 0)).toBe("cancel");
});

test("progress is clamped to 0..1", () => {
  expect(progressOf(-5, 100)).toBe(0);
  expect(progressOf(50, 100)).toBe(0.5);
  expect(progressOf(500, 100)).toBe(1);
  expect(progressOf(5, 0)).toBe(0);
});

test("movement follows the reading direction", () => {
  expect(alongDirection(120, 20, 1)).toBe(100);
  expect(alongDirection(20, 120, -1)).toBe(100);
});

test("the edge zone is the start edge in either direction", () => {
  const host = { left: 100, right: 500 };
  expect(inEdgeZone(110, host, 1)).toBe(true);
  expect(inEdgeZone(130, host, 1)).toBe(false);
  expect(inEdgeZone(95, host, 1)).toBe(false);
  expect(inEdgeZone(490, host, -1)).toBe(true);
  expect(inEdgeZone(470, host, -1)).toBe(false);
});

test("the spring settles on its target and can start from a moving state", () => {
  let motion = { x: 120, v: 900 };
  for (let i = 0; i < 120; i += 1) motion = springStep(motion, 0, 1 / 60);
  expect(isSettled(motion, 0)).toBe(true);
  // It does not blow up with a long frame.
  const long = springStep({ x: 300, v: 0 }, 0, 0.5);
  expect(Number.isFinite(long.x)).toBe(true);
});

test("the predictive preview shrinks and moves towards the edge", () => {
  const left = previewStyle(0.5, "left", 400);
  const right = previewStyle(0.5, "right", 400);
  expect(left.scale).toBeCloseTo(0.95);
  expect(left.translate).toBeGreaterThan(0);
  expect(right.translate).toBe(-left.translate);
  expect(previewStyle(0, "left", 400).radius).toBe(0);
});
