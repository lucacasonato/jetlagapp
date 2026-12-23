import { assert, assertEquals } from "@std/assert";
import { geodesicDistanceCm } from "@jetlag/geo";
import type { LayerRow } from "../tools.ts";
import { DemSampler } from "./elevation.ts";
import { AreaLayerIndex, LineLayerIndex } from "./layers.ts";
import { buildStationIndex, ELEV_RADII_M } from "./mod.ts";
import { demOf, lonLatOfPixel, ORIGIN_PX } from "./testing.ts";

const [OX, OY] = ORIGIN_PX;
/** The pixel in the middle of the 2 x 2 tiles. */
const MID: [number, number] = [OX + 256, OY + 256];

/** Ground metres of one pixel at the latitude of Monaco, zoom 13. */
function groundPerPixel(lat: number): number {
  return 2 * Math.PI * 6_378_137 * Math.cos(lat * Math.PI / 180) /
    (2 ** 13 * 256);
}

Deno.test("elevation: the centre is read bilinear, like the answer engine", async () => {
  const dem = await DemSampler.open(
    await demOf((px, py) => 100 + 0.25 * (px - OX) + 0.5 * (py - OY)),
  );
  const [lon, lat] = lonLatOfPixel(...MID);
  assertEquals(await dem.elevationAt(lon, lat), 100 + 64 + 128);
  // Halfway between two pixel centres: the mean (the surface is a plane).
  const [lon2] = lonLatOfPixel(MID[0] + 1, MID[1]);
  const mid = await dem.elevationAt((lon + lon2) / 2, lat);
  assert(Math.abs(mid - (292 + 0.125)) < 1e-6, `${mid}`);
});

Deno.test("elevation: min and max over a disk bound the surface and stay close to it", async () => {
  const dem = await DemSampler.open(
    await demOf((px) => 100 + 0.25 * (px - OX)),
  );
  const [lon, lat] = lonLatOfPixel(...MID);
  const radii = [500, 1000];
  const got = await dem.disk(lon, lat, radii);
  assertEquals(got.center, 164);
  radii.forEach((r, k) => {
    // The surface rises 0.25 m per pixel to the east.
    const reach = 0.25 * r / groundPerPixel(lat);
    const lo = 164 - reach;
    const hi = 164 + reach;
    assert(got.minAbs[k]! <= lo, `min ${got.minAbs[k]} above ${lo}`);
    assert(got.maxAbs[k]! >= hi, `max ${got.maxAbs[k]} below ${hi}`);
    // About two pixels of slack at most (the cell margin and 1 % of the radius).
    assert(lo - got.minAbs[k]! < 0.25 * (2 + r / 50), `min ${got.minAbs[k]}`);
    assert(got.maxAbs[k]! - hi < 0.25 * (2 + r / 50), `max ${got.maxAbs[k]}`);
  });
});

Deno.test("elevation: a disk that crosses sea level reaches 0, and below sea level abs() flips", async () => {
  const [lon, lat] = lonLatOfPixel(...MID);
  const crossing = await DemSampler.open(
    await demOf((px) => 0.25 * (px - MID[0])),
  );
  const a = await crossing.disk(lon, lat, [500]);
  assertEquals(a.minAbs[0], 0);
  assert(a.maxAbs[0]! > 8 && a.maxAbs[0]! < 11, `${a.maxAbs[0]}`);

  // All of it below sea level: the minimum is the shallowest point.
  const below = await DemSampler.open(
    await demOf((px) => -40 + 0.25 * (px - MID[0])),
  );
  const b = await below.disk(lon, lat, [500]);
  assert(b.minAbs[0]! > 28 && b.minAbs[0]! <= 31, `${b.minAbs[0]}`);
  assert(b.maxAbs[0]! >= 49 && b.maxAbs[0]! < 52, `${b.maxAbs[0]}`);
});

Deno.test("elevation: no tile means no data, read as sea level", async () => {
  const dem = await DemSampler.open(await demOf(() => 10));
  const got = await dem.disk(0, 0, [500]);
  assertEquals(got, { center: 0, minAbs: [0], maxAbs: [0] });
});

const line = (id: string, ...parts: [number, number][][]): LayerRow => ({
  id,
  geometry: { type: "MultiLineString", coordinates: parts },
});
const square = (
  id: string,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): LayerRow => ({
  id,
  geometry: {
    type: "MultiPolygon",
    coordinates: [[[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]]],
  },
});

Deno.test("line layers: the nearest feature in whole centimetres", () => {
  const layer = new LineLayerIndex([
    line("b", [[0.02, -0.01], [0.02, 0.01]]),
    line("a", [[0.05, -0.01], [0.05, 0.01]]),
  ]);
  const hit = layer.nearest({ lon: 0, lat: 0 })!;
  assertEquals(hit.id, "b");
  assertEquals(
    hit.distanceCm,
    geodesicDistanceCm({ lon: 0, lat: 0 }, { lon: 0.02, lat: 0 }),
  );
  assertEquals(new LineLayerIndex([]).nearest({ lon: 0, lat: 0 }), null);
});

Deno.test("area layers: 0 inside, and the signed distances of the features near a point", () => {
  const layer = new AreaLayerIndex([
    square("a", 0, 0, 0.02, 0.02),
    square("b", 0.02, 0, 0.04, 0.02),
    square("far", 0.05, 0, 0.06, 0.02),
    square("deep", -0.2, -0.2, 0.2, 0.2),
  ]);
  const p = { lon: 0.01, lat: 0.01 };
  assertEquals(layer.distance(p), { id: "a", distanceCm: 0 });
  // Outside everything: the nearest edge, here the east side of the big square.
  const outside = layer.distance({ lon: 0.3, lat: 0.01 })!;
  assertEquals(outside.id, "deep");
  assertEquals(
    outside.distanceCm,
    geodesicDistanceCm({ lon: 0.3, lat: 0.01 }, { lon: 0.2, lat: 0.01 }),
  );

  const near = layer.near(p, 1_500);
  // The two squares, and the big one that holds the point far from its edge.
  assertEquals(near.map((h) => h.id), ["a", "b", "deep"]);
  // The south and north sides are nearer than the west one: a degree of latitude is shorter.
  const edge = geodesicDistanceCm(p, { lon: 0.01, lat: 0 });
  assertEquals(near[0]!.distanceCm, -edge);
  assertEquals(
    near[1]!.distanceCm,
    geodesicDistanceCm(p, { lon: 0.02, lat: 0.01 }),
  );
  // Deep inside "deep": more than the radius from its edge, still negative and exact.
  assert(near[2]!.distanceCm < -1_000_000);
  assertEquals(new AreaLayerIndex([]).near(p, 1_500), []);
  assertEquals(new AreaLayerIndex([]).distance(p), null);
});

Deno.test("the index: nearest, near and elevation per station, in the order of the stations", async () => {
  const [lon, lat] = lonLatOfPixel(...MID);
  const e6 = (d: number) => Math.round(d * 1e6);
  const stations = [
    { lonE6: e6(lon), latE6: e6(lat) },
    { lonE6: e6(lon + 0.001), latE6: e6(lat - 0.0005) },
  ];
  const [east, north] = [lon + 0.004, lat + 0.003];
  const layers: Record<string, LayerRow[]> = {
    "coast.fgb": [line("c1", [[east, lat - 0.1], [east, lat + 0.1]])],
    "water.fgb": [square("w1", east, north, east + 0.01, north + 0.01)],
    // Given out of order: the entries come sorted by line id.
    "metro.fgb": [
      line("m2", [[lon - 0.01, lat - 0.1], [lon - 0.01, lat + 0.1]]),
      line("m1", [[lon + 0.003, lat - 0.1], [lon + 0.003, lat + 0.1]], [[
        lon + 0.003,
        lat + 0.1,
      ], [lon + 0.1, lat + 0.1]]),
    ],
    "div.fgb": [
      square("d1", lon - 0.05, lat - 0.05, lon + 0.002, lat + 0.05),
      square("d2", lon + 0.002, lat - 0.05, lon + 0.05, lat + 0.05),
    ],
  };
  const read: string[] = [];
  const index = await buildStationIndex({
    stations,
    layerFiles: {
      coastline: "coast.fgb",
      body_of_water: "water.fgb",
      admin_division_1: "div.fgb",
      metro_line: "metro.fgb",
    },
    demArchive: await demOf((px) => 100 + 0.25 * (px - OX)),
    readLayer: (path) => {
      read.push(path);
      return Promise.resolve(layers[path]!);
    },
  });
  assertEquals(read.toSorted(), [
    "coast.fgb",
    "div.fgb",
    "metro.fgb",
    "water.fgb",
  ]);

  // Every fixed layer has a column per station; layers without a file are empty (-1).
  assertEquals(Object.keys(index.nearest), [
    "coastline",
    "international_border",
    "admin_border_1",
    "admin_border_2",
    "high_speed_line",
    "body_of_water",
    "metro_line:m1",
    "metro_line:m2",
  ]);
  // A metro line entry measures to that line alone, and names it by the line id.
  const here = { lon: stations[0]!.lonE6 / 1e6, lat: stations[0]!.latE6 / 1e6 };
  assertEquals(index.nearest["metro_line:m1"], {
    dCm: [
      geodesicDistanceCm(here, { lon: lon + 0.003, lat: here.lat }),
      geodesicDistanceCm(
        { lon: stations[1]!.lonE6 / 1e6, lat: stations[1]!.latE6 / 1e6 },
        { lon: lon + 0.003, lat: stations[1]!.latE6 / 1e6 },
      ),
    ],
    feature: ["m1", "m1"],
  });
  assertEquals(index.nearest["metro_line:m2"]!.feature, ["m2", "m2"]);
  assert(
    index.nearest["metro_line:m2"]!.dCm[0]! >
      index.nearest["metro_line:m1"]!.dCm[0]!,
  );
  assertEquals(index.nearest.admin_border_1, {
    dCm: [-1, -1],
    feature: ["", ""],
  });
  assertEquals(index.nearest.coastline.feature, ["c1", "c1"]);
  assertEquals(
    index.nearest.coastline.dCm[0],
    geodesicDistanceCm(
      { lon: stations[0]!.lonE6 / 1e6, lat: stations[0]!.latE6 / 1e6 },
      { lon: east, lat: stations[0]!.latE6 / 1e6 },
    ),
  );
  assertEquals(index.nearest.body_of_water.feature, ["w1", "w1"]);

  // Station 0 is in d1 and 0.002 degrees from d2; station 1 is in d1 too, 0.001 from d2.
  const d = index.near.admin_division_1;
  assertEquals(d.start, [0, 2, 4]);
  assertEquals(d.feature, ["d1", "d2", "d1", "d2"]);
  assert(d.dCm[0]! < 0 && d.dCm[1]! > 0 && d.dCm[2]! < 0 && d.dCm[3]! > 0);
  assert(d.dCm[3]! < d.dCm[1]!);
  assertEquals(index.near.landmass, { start: [0, 0, 0], feature: [], dCm: [] });

  assertEquals(index.elev.radiiM, ELEV_RADII_M);
  assertEquals(index.elev.centerDm[0], 1640);
  assert(index.elev.centerDm[1]! > 1640);
  index.elev.radiiM.forEach((_, k) => {
    assertEquals(index.elev.minAbsDm[k]!.length, 2);
    assert(index.elev.minAbsDm[k]![0]! <= 1640);
    assert(index.elev.maxAbsDm[k]![0]! >= 1640);
  });
});

Deno.test("the index: no stations and no layers still give valid, empty columns", async () => {
  const index = await buildStationIndex({
    stations: [],
    layerFiles: {},
    demArchive: null,
    readLayer: () => Promise.reject(new Error("nothing to read")),
  });
  assertEquals(index.nearest.coastline, { dCm: [], feature: [] });
  assertEquals(index.near.admin_division_2, {
    start: [0],
    feature: [],
    dCm: [],
  });
  assertEquals(index.elev.centerDm, []);
  assertEquals(index.elev.minAbsDm, ELEV_RADII_M.map(() => []));
});
