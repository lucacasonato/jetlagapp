import { expect, test } from "vitest";
import {
  boxBetween,
  brushRadius,
  cellSize,
  clampRedactView,
  extend,
  keepsBox,
  type Placement,
  REDACT_MAX_SCALE,
  toPicture,
  zoomRedact,
} from "./redact.ts";

const image = { width: 1200, height: 800 };
// The picture fits the width: 0.5 CSS pixels per picture pixel, 600 by 400.
const stage = { width: 600, height: 500 };
const fitted: Placement = { stage, image, scale: 1, x: 0, y: 0 };

test("a box is the same whichever corner the drag starts at, and stays in the picture", () => {
  expect(boxBetween({ x: 0.8, y: 0.6 }, { x: 0.2, y: 0.1 })).toEqual({
    kind: "box",
    x: 0.2,
    y: 0.1,
    width: 0.6000000000000001,
    height: 0.5,
  });
  const out = boxBetween({ x: -0.5, y: 0.5 }, { x: 0.25, y: 1.5 });
  expect(out).toMatchObject({ x: 0, y: 0.5, width: 0.25, height: 0.5 });
});

test("a stage point maps to the picture, also when zoomed and panned", () => {
  expect(toPicture({ x: 300, y: 250 }, fitted)).toEqual({ x: 0.5, y: 0.5 });
  expect(toPicture({ x: 0, y: 50 }, fitted)).toEqual({ x: 0, y: 0 });
  const zoomed: Placement = { ...fitted, scale: 2, x: 100, y: 0 };
  // The centre of the stage is now 100 CSS px left of the picture's centre:
  // 50 CSS px at zoom 1, 100 picture pixels.
  const p = toPicture({ x: 300, y: 250 }, zoomed);
  expect(p.x).toBeCloseTo((600 - 100) / 1200);
  expect(p.y).toBeCloseTo(0.5);
});

test("the brush keeps its width on screen: zooming in makes it finer on the picture", () => {
  const at1 = brushRadius(fitted);
  const at4 = brushRadius({ ...fitted, scale: 4 });
  expect(at1 * 1200 * 0.5).toBeCloseTo(16);
  expect(at4).toBeCloseTo(at1 / 4);
});

test("a tiny box is a slip, unless zoomed in far enough to mean it", () => {
  const box = boxBetween({ x: 0.5, y: 0.5 }, { x: 0.505, y: 0.505 });
  expect(keepsBox(box, fitted)).toBe(false);
  expect(keepsBox(box, { ...fitted, scale: 4 })).toBe(true);
});

test("a stroke skips points right on top of the last one", () => {
  const one = extend([{ x: 0.5, y: 0.5 }], { x: 0.501, y: 0.5 }, 0.02);
  expect(one).toHaveLength(1);
  const two = extend(one, { x: 0.52, y: 0.5 }, 0.02);
  expect(two).toHaveLength(2);
});

test("the mosaic cell scales with the picture", () => {
  expect(cellSize({ width: 3600, height: 2400 })).toBe(150);
  expect(cellSize({ width: 72, height: 48 })).toBe(4);
});

test("zoom stays in range and pans stop at the picture's edge", () => {
  const centre = { x: 0, y: 0 };
  const most = zoomRedact({ scale: 1, x: 0, y: 0 }, 100, centre, stage, image);
  expect(most.scale).toBe(REDACT_MAX_SCALE);
  const least = zoomRedact({ scale: 2, x: 0, y: 0 }, 0.1, centre, stage, image);
  expect(least).toEqual({ scale: 1, x: 0, y: 0 });
  // At 2x the picture is 1200 by 800 CSS px in a 600 by 500 stage.
  expect(clampRedactView({ scale: 2, x: 999, y: -999 }, stage, image))
    .toEqual({ scale: 2, x: 300, y: -150 });
});
