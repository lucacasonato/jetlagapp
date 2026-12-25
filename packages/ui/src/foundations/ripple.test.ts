import { expect, test } from "vitest";
import {
  farthestCorner,
  isInside,
  parseDuration,
  pointInside,
  realRadius,
  rippleGeometry,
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

test("the ripple circle is centred on the origin and reaches the far corner", () => {
  const g = rippleGeometry({ x: 20, y: 10 }, box);
  expect(g.left + g.size / 2).toBeCloseTo(20);
  expect(g.top + g.size / 2).toBeCloseTo(10);
  expect(g.size / 2).toBeCloseTo(Math.hypot(180, 38));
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

test("a pill's real radius is half its height, never 9999", () => {
  expect(realRadius("9999px", box)).toBe(24);
  expect(realRadius("10px", box)).toBe(10);
  expect(realRadius("50%", { width: 48, height: 48 })).toBe(24);
  expect(realRadius("0px", box)).toBe(0);
  expect(realRadius("", box)).toBe(0);
});
