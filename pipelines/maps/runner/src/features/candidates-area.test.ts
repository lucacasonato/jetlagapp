import { ClipArea } from "@jetlag/geo";
import type { BBoxDeg } from "@jetlag/maps-protocol";
import { assertEquals } from "@std/assert";
import { buildCandidates } from "./candidates.ts";
import { node } from "./fixtures.ts";
import type { OsmFeature } from "./types.ts";

const BBOX: BBoxDeg = [7.4, 43.7, 7.5, 43.8];
const SQUARE = [[7.4, 43.7], [7.5, 43.7], [7.5, 43.8], [7.4, 43.8]] as [
  number,
  number,
][];

const museums = (features: OsmFeature[], area: ClipArea) =>
  buildCandidates({
    features,
    bbox: BBOX,
    area,
    config: undefined,
    signals: {},
  })
    .get("museum")!.candidates.map((c) => [c.id, c.status]);

Deno.test("a cut-out in the border: objects in it do not exist, ones close to its edge are info only", () => {
  const area = new ClipArea({
    bbox: BBOX,
    shapes: [
      { mode: "add", ring: SQUARE },
      {
        mode: "subtract",
        ring: [[7.44, 43.74], [7.46, 43.74], [7.46, 43.76], [7.44, 43.76]],
      },
    ],
  });
  assertEquals(
    museums([
      node(1, { tourism: "museum", name: "In" }, 7.42, 43.72),
      // The middle of the cut-out: about 800 m from its edge.
      node(2, { tourism: "museum", name: "Hole" }, 7.45, 43.75),
      // Inside the cut-out, about 30 m from its edge.
      node(3, { tourism: "museum", name: "Rim" }, 7.4403, 43.75),
    ], area),
    [["osm:n1", "included"], ["osm:n3", "outside_border"]],
  );
});

Deno.test("a drawn border smaller than the box: objects in the box but outside the border do not exist", () => {
  const area = new ClipArea({
    bbox: BBOX,
    shapes: [{ mode: "add", ring: [[7.4, 43.7], [7.5, 43.7], [7.4, 43.74]] }],
  });
  assertEquals(
    museums([
      node(1, { tourism: "museum", name: "In" }, 7.41, 43.71),
      node(2, { tourism: "museum", name: "North" }, 7.45, 43.78),
    ], area),
    [["osm:n1", "included"]],
  );
});

Deno.test("features in an exclusion zone count by default, and do not when the map says so", () => {
  const make = (featuresInExclusionsCount: boolean) =>
    museums(
      [
        node(1, { tourism: "museum", name: "In" }, 7.45, 43.75),
        node(2, { tourism: "museum", name: "Zone" }, 7.42, 43.72),
      ],
      new ClipArea({
        bbox: BBOX,
        shapes: [{ mode: "add", ring: SQUARE }],
        exclusions: [{
          id: "z",
          ring: [[7.41, 43.71], [7.43, 43.71], [7.43, 43.73], [7.41, 43.73]],
        }],
        featuresInExclusionsCount,
      }),
    );
  assertEquals(make(true).map(([id]) => id), ["osm:n1", "osm:n2"]);
  assertEquals(make(false).map(([id]) => id), ["osm:n1"]);
});
