import { expect, test } from "vitest";
import {
  computePosition,
  parsePlacement,
  type PositionInput,
} from "./position.ts";

const base: PositionInput = {
  anchor: { x: 100, y: 100, width: 40, height: 20 },
  floating: { width: 80, height: 60 },
  bounds: { x: 0, y: 0, width: 400, height: 400 },
  placement: { side: "bottom", align: "start" },
  rtl: false,
  gap: 4,
  margin: 8,
};

test("parses placements", () => {
  expect(parsePlacement("bottom-start")).toEqual({
    side: "bottom",
    align: "start",
  });
  expect(parsePlacement("top")).toEqual({ side: "top", align: "center" });
  expect(parsePlacement("nonsense")).toEqual({
    side: "bottom",
    align: "center",
  });
});

test("bottom-start sits under the anchor's start edge", () => {
  expect(computePosition(base)).toEqual({
    x: 100,
    y: 124,
    side: "bottom",
    room: 400 - 8 - 124,
  });
});

test("start and end swap in right-to-left text", () => {
  const rtl = computePosition({ ...base, rtl: true });
  // Aligned to the anchor's right edge.
  expect(rtl.x).toBe(100 + 40 - 80);
  const side = computePosition({
    ...base,
    placement: { side: "start", align: "center" },
    rtl: true,
  });
  expect(side.x).toBe(100 + 40 + 4);
});

test("flips to the top when the bottom overflows", () => {
  const low = computePosition({
    ...base,
    anchor: { x: 100, y: 350, width: 40, height: 20 },
  });
  expect(low.side).toBe("top");
  expect(low.y).toBe(350 - 60 - 4);
});

test("stays on the requested side when neither side fits", () => {
  const tiny = computePosition({
    ...base,
    anchor: { x: 100, y: 40, width: 40, height: 20 },
    bounds: { x: 0, y: 0, width: 400, height: 100 },
  });
  expect(tiny.side).toBe("bottom");
});

test("clamps the cross axis inside the bounds", () => {
  const edge = computePosition({
    ...base,
    anchor: { x: 380, y: 100, width: 20, height: 20 },
  });
  expect(edge.x).toBe(400 - 8 - 80);
  const left = computePosition({
    ...base,
    anchor: { x: -20, y: 100, width: 20, height: 20 },
  });
  expect(left.x).toBe(8);
});

test("a box larger than the bounds sticks to the start edge", () => {
  const big = computePosition({
    ...base,
    floating: { width: 500, height: 60 },
  });
  expect(big.x).toBe(8);
});

test("says how much height the chosen side has", () => {
  // Under the anchor, to the bottom margin.
  expect(computePosition(base).room).toBe(400 - 8 - (100 + 20 + 4));
  // Flipped above it: from the top margin to the anchor.
  const low = computePosition({
    ...base,
    anchor: { x: 100, y: 350, width: 40, height: 20 },
  });
  expect(low.room).toBe(350 - 4 - 8);
  // Beside it: the whole height less the margins.
  const side = computePosition({
    ...base,
    placement: { side: "end", align: "start" },
  });
  expect(side.room).toBe(400 - 16);
});
