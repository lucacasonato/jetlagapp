import { expect, test } from "vitest";
import { clampView, FIT, MAX_SCALE, pan, stepScale, zoomAt } from "./zoom.ts";

const stage = { width: 400, height: 300 };

test("the scale stays between fit and the maximum", () => {
  expect(zoomAt(FIT, 0.1, { x: 0, y: 0 }, stage).scale).toBe(1);
  expect(zoomAt(FIT, 100, { x: 0, y: 0 }, stage).scale).toBe(MAX_SCALE);
});

test("at fit there is nothing to pan", () => {
  expect(pan(FIT, 50, 50, stage)).toEqual(FIT);
});

test("zoomed, the pan stops at the edge of the picture", () => {
  const view = clampView({ scale: 2, x: 999, y: -999 }, stage);
  expect(view).toEqual({ scale: 2, x: 200, y: -150 });
});

test("zooming keeps the point under the focus where it is", () => {
  // The focus is 100 px right of centre. After a 2x zoom the picture shifts
  // left by 100 so the same spot stays under the finger.
  const view = zoomAt(FIT, 2, { x: 100, y: 0 }, stage);
  expect(view.scale).toBe(2);
  expect(view.x).toBe(-100);
  expect(view.y).toBe(0);
});

test("zooming out to fit recentres the picture", () => {
  const zoomed = zoomAt(FIT, 2, { x: 100, y: 0 }, stage);
  const back = zoomAt(zoomed, 0.5, { x: 0, y: 0 }, stage);
  expect(back).toEqual(FIT);
});

test("the buttons double and halve", () => {
  expect(stepScale({ scale: 1, x: 0, y: 0 }, "in")).toBe(2);
  expect(stepScale({ scale: 4, x: 0, y: 0 }, "out")).toBe(2);
});
