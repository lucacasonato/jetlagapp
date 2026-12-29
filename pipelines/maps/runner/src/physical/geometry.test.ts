import { assert, assertEquals } from "@std/assert";
import {
  aeqdProj,
  bboxWkt,
  clipRegionOf,
  densifyRing,
  expandBbox,
  multiPolygonWkt,
  sqlString,
} from "./geometry.ts";
import { TEST_INPUTS } from "../testing.ts";

Deno.test("a bbox grows by metres on every side", () => {
  const [minLon, minLat, maxLon, maxLat] = expandBbox(
    [7.4, 43.7, 7.5, 43.8],
    50_000,
  );
  // 50 km is about 0.45 degrees of latitude and 0.62 degrees of longitude here.
  assert(Math.abs(minLat - (43.7 - 0.452)) < 0.01);
  assert(Math.abs(maxLat - (43.8 + 0.452)) < 0.01);
  assert(Math.abs(minLon - (7.4 - 0.62)) < 0.03);
  assert(Math.abs(maxLon - (7.5 + 0.62)) < 0.03);
});

Deno.test("the world edge clamps the grown bbox", () => {
  assertEquals(
    expandBbox([-179.9, -84.9, 179.9, 84.9], 50_000),
    [-180, -85, 180, 85],
  );
});

Deno.test("long edges get points so they stay on their parallel", () => {
  const ring = densifyRing([[0, 0], [0.05, 0], [0.05, 0.02], [0, 0], [0, 0]]);
  // 0.05 degrees in steps of at most 0.01 degrees: five steps.
  const along = ring.filter(([, y]) => y === 0);
  assertEquals(along.length >= 6, true);
  for (let i = 1; i < ring.length; i++) {
    const [x0, y0] = ring[i - 1]!;
    const [x1, y1] = ring[i]!;
    assert(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) <= 0.0101);
  }
  assertEquals(ring[0], [0, 0]);
  assertEquals(ring.at(-1), [0, 0]);
});

Deno.test("WKT of a polygon with a hole, and of no polygons", () => {
  const wkt = multiPolygonWkt([[
    [[0, 0], [0.004, 0], [0.004, 0.004], [0, 0.004], [0, 0]],
    [[0.001, 0.001], [0.002, 0.001], [0.002, 0.002], [0.001, 0.001]],
  ]]);
  assert(wkt.startsWith("MULTIPOLYGON (((0 0, 0.004 0, "));
  assertEquals(wkt.split("), (").length, 2);
  assertEquals(multiPolygonWkt([]), "MULTIPOLYGON EMPTY");
  assert(bboxWkt([7.4, 43.7, 7.5, 43.8]).includes("7.5 43.8"));
});

Deno.test("the projection is centred on the bbox", () => {
  assertEquals(
    aeqdProj([7.4, 43.7, 7.5, 43.8]),
    "+proj=aeqd +lat_0=43.75 +lon_0=7.45 +datum=WGS84 +units=m +no_defs",
  );
});

Deno.test("the region of a build without a drawn border is its bbox, with no exclusions", () => {
  const region = clipRegionOf(TEST_INPUTS);
  assertEquals(region.bbox, [7.4, 43.7, 7.5, 43.8]);
  assertEquals(region.exclusions, []);
  assertEquals(region.border.length, 1);
  assertEquals(region.featuresInExclusionsCount, true);
});

Deno.test("the region of a build is the drawn border with its cut-outs, and the exclusion zones", () => {
  const region = clipRegionOf({
    ...TEST_INPUTS,
    border: {
      bbox: [7.4, 43.7, 7.5, 43.8],
      shapes: [
        {
          id: "b",
          mode: "add",
          ring: [[7.4, 43.7], [7.5, 43.7], [7.5, 43.8], [7.4, 43.8]],
        },
        {
          id: "c",
          mode: "subtract",
          ring: [[7.44, 43.74], [7.46, 43.74], [7.46, 43.76], [7.44, 43.76]],
        },
      ],
    },
    exclusions: [{
      id: "z",
      ring: [[7.41, 43.71], [7.43, 43.71], [7.43, 43.73], [7.41, 43.73]],
    }],
    featuresInExclusionsCount: false,
  });
  // One polygon: the outer ring and the hole, both closed.
  assertEquals(region.border.length, 1);
  assertEquals(region.border[0]!.length, 2);
  for (const ring of region.border[0]!) assertEquals(ring[0], ring.at(-1));
  assertEquals(region.exclusions.length, 1);
  assertEquals(region.featuresInExclusionsCount, false);
  const wkt = multiPolygonWkt(region.border);
  assertEquals(wkt.split("), (").length, 2);
});

Deno.test("quotes in SQL strings are doubled", () => {
  assertEquals(sqlString("it's"), "'it''s'");
});
