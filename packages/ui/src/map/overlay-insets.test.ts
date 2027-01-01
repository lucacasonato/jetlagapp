import { expect, test } from "vitest";
import { type Box, overlayInsets } from "./overlay-insets.ts";

// A phone's map: 390 by 700.
const view: Box = { left: 0, top: 0, right: 390, bottom: 700 };
const at = (left: number, top: number, width: number, height: number): Box => ({
  left,
  top,
  right: left + width,
  bottom: top + height,
});

test("a map with nothing over it is free to the edges", () => {
  expect(overlayInsets(view, [])).toEqual({
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  });
});

test("the control column takes the end, the chip the top, the credits the bottom", () => {
  const insets = overlayInsets(view, [
    at(318, 12, 60, 200), // the control column, top end
    at(12, 12, 48, 48), // the rules button, top start
    at(72, 16, 240, 36), // the status chip, top middle
    at(4, 672, 260, 24), // the credits
    at(4, 644, 90, 24), // the scale bar, above the credits
  ]);
  expect(insets).toEqual({ top: 60, right: 72, bottom: 56, left: 0 });
});

test("a column that runs the whole height (Android) still takes the end", () => {
  expect(overlayInsets(view, [at(318, 16, 56, 668)]).right).toBe(72);
});

test("a wide bar at the bottom takes the bottom, overlays outside count for nothing", () => {
  const insets = overlayInsets(view, [
    at(8, 600, 374, 92),
    at(400, 0, 100, 100),
    at(0, 720, 390, 60),
  ]);
  expect(insets).toEqual({ top: 0, right: 0, bottom: 100, left: 0 });
});

test("the view's own offset in the page does not matter", () => {
  const moved: Box = { left: 300, top: 50, right: 690, bottom: 750 };
  expect(overlayInsets(moved, [at(618, 62, 60, 200)])).toEqual({
    top: 0,
    right: 72,
    bottom: 0,
    left: 0,
  });
});
