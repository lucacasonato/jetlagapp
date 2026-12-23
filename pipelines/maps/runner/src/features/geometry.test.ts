import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import type { BBoxDeg } from "@jetlag/maps-protocol";
import {
  areaIcon,
  distanceToBboxM,
  geometryAreaHa,
  haversineM,
  lineMidpoint,
  pointInPolygon,
  poleOfInaccessibility,
  polygonAreaM2,
} from "./geometry.ts";

const box = (x: number, y: number, w: number, h: number) =>
  [[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]] as const;

Deno.test("area of a small box is close to the planar value", () => {
  // 0.01 degrees at 47N: about 757 m by 1113 m.
  const area = polygonAreaM2([box(9, 47, 0.01, 0.01)]);
  assertAlmostEquals(area, 843_300, 3_000);
});

Deno.test("holes are subtracted", () => {
  const full = polygonAreaM2([box(9, 47, 0.01, 0.01)]);
  const holed = polygonAreaM2([
    box(9, 47, 0.01, 0.01),
    box(9.002, 47.002, 0.002, 0.002),
  ]);
  assert(holed < full);
  assertAlmostEquals(
    (full - holed) / polygonAreaM2([box(9.002, 47.002, 0.002, 0.002)]),
    1,
    0.001,
  );
});

Deno.test("hectares are only defined for areas", () => {
  assertEquals(
    geometryAreaHa({ type: "Point", coordinates: [1, 2] }),
    undefined,
  );
  assert(
    geometryAreaHa({
      type: "Polygon",
      coordinates: [box(9, 47, 0.001, 0.001)],
    })! >
      0.5,
  );
});

Deno.test("point in polygon respects holes", () => {
  const rings = [box(0, 0, 10, 10), box(4, 4, 2, 2)];
  assert(pointInPolygon([1, 1], rings));
  assert(!pointInPolygon([5, 5], rings));
  assert(!pointInPolygon([11, 1], rings));
});

Deno.test("the pole of inaccessibility of a C shape is inside the thick part", () => {
  // A C shape: the centroid is in the gap, the pole is not.
  const c = [
    [
      [0, 0],
      [0.01, 0],
      [0.01, 0.002],
      [0.002, 0.002],
      [0.002, 0.008],
      [0.01, 0.008],
      [0.01, 0.01],
      [0, 0.01],
      [0, 0],
    ] as const,
  ][0]!;
  const pole = poleOfInaccessibility([c]);
  assert(pointInPolygon(pole, [c]));
  // The widest part is the left bar, 0.002 wide: the pole sits at its centre line.
  assert(pole[0] < 0.004, `pole lon ${pole[0]}`);
});

Deno.test("the icon of a multipolygon is in its largest part", () => {
  const icon = areaIcon({
    type: "MultiPolygon",
    coordinates: [[box(0, 0, 0.001, 0.001)], [box(1, 1, 0.01, 0.01)]],
  });
  assert(icon[0] > 1 && icon[1] > 1);
});

Deno.test("a degenerate polygon does not hang the search", () => {
  const pole = poleOfInaccessibility([[[0, 0], [0, 0], [0, 0], [0, 0]]]);
  assertEquals(pole, [0, 0]);
});

Deno.test("midpoint of a line is half way along its length", () => {
  const mid = lineMidpoint([[0, 0], [0.01, 0], [0.01, 0.01]]);
  // 0.01 deg east and 0.01 north have almost the same length: the middle is the corner.
  assertAlmostEquals(mid[0], 0.01, 0.0002);
  assertAlmostEquals(mid[1], 0, 0.0002);
});

Deno.test("distance to the border box", () => {
  const bbox: BBoxDeg = [7.4, 43.7, 7.5, 43.8];
  assertEquals(distanceToBboxM([7.45, 43.75], bbox), 0);
  assertAlmostEquals(distanceToBboxM([7.4 - 0.001, 43.75], bbox), 81, 2);
  assertAlmostEquals(
    haversineM([0, 0], [0, 1]),
    111_195,
    5,
  );
});
