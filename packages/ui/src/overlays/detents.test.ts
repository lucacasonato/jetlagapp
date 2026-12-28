import { expect, test } from "vitest";
import { defaultDetents, detentHeights, snap, stepDetent } from "./detents.ts";

const measures = { available: 800, header: 72, content: 300 };

test("heights are sorted and sized from the available space", () => {
  const heights = detentHeights(["large", "peek", "medium"], measures);
  expect(heights).toEqual([
    { detent: "peek", height: 72 },
    { detent: "medium", height: 400 },
    { detent: "large", height: 680 },
  ]);
});

test("tall is between medium and large", () => {
  expect(detentHeights(["large", "tall", "medium"], measures)).toEqual([
    { detent: "medium", height: 400 },
    { detent: "tall", height: 496 },
    { detent: "large", height: 680 },
  ]);
});

test("fit is the content, capped at large", () => {
  expect(detentHeights(["fit"], measures)[0]?.height).toBe(300);
  expect(
    detentHeights(["fit"], { ...measures, content: 2000 })[0]?.height,
  ).toBe(680);
});

test("a detent that repeats a height is dropped", () => {
  const heights = detentHeights(["fit", "medium"], {
    ...measures,
    content: 400,
  });
  expect(heights).toHaveLength(1);
});

const rest = detentHeights(["peek", "medium", "large"], measures);

test("a slow drag settles on the nearest detent", () => {
  expect(snap({ heights: rest, height: 380, velocity: 0, dismissible: true }))
    .toEqual({ kind: "detent", detent: "medium" });
  expect(snap({ heights: rest, height: 600, velocity: 0, dismissible: true }))
    .toEqual({ kind: "detent", detent: "large" });
});

test("a flick carries the sheet to the next detent", () => {
  // Released near medium but moving up fast: projected near large.
  expect(
    snap({ heights: rest, height: 420, velocity: -1.5, dismissible: true }),
  )
    .toEqual({ kind: "detent", detent: "large" });
  expect(snap({ heights: rest, height: 420, velocity: 1.5, dismissible: true }))
    .toEqual({ kind: "detent", detent: "peek" });
});

test("a drag far below the lowest detent dismisses, if allowed", () => {
  expect(snap({ heights: rest, height: 20, velocity: 0, dismissible: true }))
    .toEqual({ kind: "dismiss" });
  expect(snap({ heights: rest, height: 20, velocity: 0, dismissible: false }))
    .toEqual({ kind: "detent", detent: "peek" });
});

test("stepping moves one detent and stops at the ends", () => {
  expect(stepDetent(rest, "peek", "up")).toBe("medium");
  expect(stepDetent(rest, "large", "up")).toBe("large");
  expect(stepDetent(rest, "large", "down")).toBe("medium");
  expect(stepDetent(rest, "peek", "down")).toBe("peek");
});

test("default detents by size", () => {
  expect(defaultDetents("fit", false)).toEqual(["fit"]);
  expect(defaultDetents("medium", false)).toEqual(["medium", "large"]);
  expect(defaultDetents("full", false)).toEqual(["full"]);
  expect(defaultDetents("medium", true)).toEqual(["peek", "medium", "large"]);
});
