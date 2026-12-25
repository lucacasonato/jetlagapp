import { expect, test } from "vitest";
import { sampleSpring, springPosition } from "./spring.ts";

const DEFAULT = { stiffness: 380, damping: 30, mass: 1 };
const BOUNCY = { stiffness: 500, damping: 22, mass: 1 };

test("a spring starts at 0 and ends at 1", () => {
  expect(springPosition(DEFAULT, 0)).toBeCloseTo(0, 6);
  expect(springPosition(DEFAULT, 3)).toBeCloseTo(1, 4);
});

test("an under-damped spring overshoots, a critically damped one does not", () => {
  const peak = (params: typeof DEFAULT) =>
    Math.max(
      ...Array.from({ length: 300 }, (_, i) => springPosition(params, i / 100)),
    );
  expect(peak(BOUNCY)).toBeGreaterThan(1.01);
  expect(peak({ stiffness: 400, damping: 40, mass: 1 })).toBeLessThanOrEqual(
    1.0000001,
  );
  expect(peak({ stiffness: 400, damping: 80, mass: 1 })).toBeLessThanOrEqual(
    1.0000001,
  );
});

test("the easing is a linear() list that ends at 1, with a duration in ms", () => {
  const spring = sampleSpring(DEFAULT);
  expect(spring.easing).toMatch(/^linear\(0, .*, 1\)$/);
  expect(spring.durationMs).toBeGreaterThan(150);
  expect(spring.durationMs).toBeLessThan(1000);
  // A stiffer spring settles sooner.
  expect(sampleSpring({ ...DEFAULT, stiffness: 1500 }).durationMs).toBeLessThan(
    spring.durationMs,
  );
});
