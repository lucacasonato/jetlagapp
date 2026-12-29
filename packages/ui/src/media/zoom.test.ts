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

// A stage that fills the screen, and a wide picture that fits between the bars.
const screen = { width: 390, height: 844 };
const wide = { width: 390, height: 260 };

test("a picture smaller than the screen does not pan on the axis it does not fill", () => {
  // At 2x the picture is 780 wide (over 390) and 520 tall (under 844).
  const view = clampView({ scale: 2, x: 999, y: 999 }, screen, wide);
  expect(view).toEqual({ scale: 2, x: 195, y: 0 });
});

test("zoomed far enough it fills the screen edge to edge and pans on both axes", () => {
  // At 4x the picture is 1560 by 1040: it overflows the screen both ways.
  const view = clampView({ scale: 4, x: -999, y: -999 }, screen, wide);
  expect(view).toEqual({ scale: 4, x: -585, y: -98 });
});

test("at fit a picture that is smaller than the screen has nothing to pan", () => {
  expect(pan(FIT, 50, 50, screen, wide)).toEqual(FIT);
});

test("without a content size the stage is the picture", () => {
  expect(clampView({ scale: 2, x: 999, y: 0 }, stage)).toEqual(
    clampView({ scale: 2, x: 999, y: 0 }, stage, stage),
  );
});

test("the buttons double and halve", () => {
  expect(stepScale({ scale: 1, x: 0, y: 0 }, "in")).toBe(2);
  expect(stepScale({ scale: 4, x: 0, y: 0 }, "out")).toBe(2);
});
