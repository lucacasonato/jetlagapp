import { expect, test } from "vitest";
import {
  farthestCorner,
  isInside,
  parseDuration,
  pointInside,
  RIPPLE_BASE,
} from "./ripple.ts";

const box = { width: 200, height: 48 };

test("the ripple has to reach the farthest corner", () => {
  expect(farthestCorner({ x: 0, y: 0 }, box)).toBeCloseTo(Math.hypot(200, 48));
  expect(farthestCorner({ x: 100, y: 24 }, box)).toBeCloseTo(
    Math.hypot(100, 24),
  );
  expect(farthestCorner({ x: 190, y: 40 }, box)).toBeCloseTo(
    Math.hypot(190, 40),
  );
});

test("a pointer position is relative to the element", () => {
  const rect = { left: 10, top: 20 } as DOMRectReadOnly;
  expect(pointInside({ clientX: 30, clientY: 25 }, rect)).toEqual({
    x: 20,
    y: 5,
  });
});

test("inside means within the box, edges included", () => {
  expect(isInside({ x: 0, y: 0 }, box)).toBe(true);
  expect(isInside({ x: 200, y: 48 }, box)).toBe(true);
  expect(isInside({ x: -1, y: 10 }, box)).toBe(false);
  expect(isInside({ x: 10, y: 49 }, box)).toBe(false);
});

test("duration tokens are read in milliseconds", () => {
  expect(parseDuration("450ms", 1)).toBe(450);
  expect(parseDuration(" 0.45s ", 1)).toBe(450);
  expect(parseDuration("", 7)).toBe(7);
  expect(parseDuration("fast", 7)).toBe(7);
});

test("the base size is what the scale is relative to", () => {
  expect(RIPPLE_BASE).toBeGreaterThan(0);
});
