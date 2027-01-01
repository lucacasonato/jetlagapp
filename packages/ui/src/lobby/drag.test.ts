import { expect, test } from "vitest";
import { edgeScroll, hitZone, pressKind, pressStep } from "./drag.ts";

test("a mouse or the handle lifts after a small move, a finger on the row only after a hold", () => {
  expect(pressKind("mouse", false)).toBe("drag");
  expect(pressKind("touch", true)).toBe("drag");
  expect(pressKind("touch", false)).toBe("hold");
  expect(pressStep("drag", 2, 10)).toBe("wait");
  expect(pressStep("drag", 5, 10)).toBe("lift");
  expect(pressStep("hold", 0, 100)).toBe("wait");
  expect(pressStep("hold", 3, 249)).toBe("wait");
  expect(pressStep("hold", 0, 250)).toBe("lift");
  // Moving before the hold is a scroll.
  expect(pressStep("hold", 12, 100)).toBe("cancel");
});

test("the drop zone is the one under the point, and the unassigned list is a zone", () => {
  const zones = [
    { to: "a", rect: { left: 0, top: 0, right: 100, bottom: 50 } },
    { to: null, rect: { left: 0, top: 60, right: 100, bottom: 100 } },
  ];
  expect(hitZone(zones, 10, 10)).toEqual({ to: "a" });
  expect(hitZone(zones, 10, 70)).toEqual({ to: null });
  expect(hitZone(zones, 10, 55)).toBeUndefined();
  expect(hitZone(zones, 200, 10)).toBeUndefined();
});

test("the page scrolls near an edge, faster the closer, and not in the middle", () => {
  expect(edgeScroll(400, 0, 800)).toBe(0);
  expect(edgeScroll(0, 0, 800)).toBe(-18);
  expect(edgeScroll(36, 0, 800)).toBe(-9);
  expect(edgeScroll(800, 0, 800)).toBe(18);
  expect(edgeScroll(764, 0, 800)).toBe(9);
  expect(edgeScroll(-50, 0, 800)).toBe(-18);
});
