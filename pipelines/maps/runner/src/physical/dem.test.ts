import { assert, assertEquals, assertRejects } from "@std/assert";
import { BuildFailure } from "../errors.ts";
import { DEM_STEP_M } from "./constants.ts";
import { fakeElevationM, fakeFetch, FakeTools } from "../testing.ts";
import {
  buildDem,
  decodeTerrarium,
  encodeTerrarium,
  findDemSources,
  glo30Cells,
  glo30Name,
  latToTileY,
  lonToTileX,
  mercatorExtent,
  tileRange,
} from "./dem.ts";
import { PmtilesReader } from "./pmtiles.ts";
import { demElevationAt } from "./verify.ts";

const BBOX: [number, number, number, number] = [7.4, 43.7, 7.5, 43.8];
const R = 6_378_137;
const mercator = (lon: number, lat: number) =>
  [
    R * lon * Math.PI / 180,
    R * Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360)),
  ] as const;

Deno.test("Terrarium encodes metres with a resolution of 1/256 m", () => {
  assertEquals(encodeTerrarium(0), [128, 0, 0]);
  assertEquals(encodeTerrarium(-32768), [0, 0, 0]);
  for (const e of [0, 1, 250.5, 1462.2, -430.3, 8848.86, -0.2]) {
    const [r, g, b] = encodeTerrarium(e);
    assert(Math.abs(decodeTerrarium(r, g, b) - e) <= 1 / 512 + 1e-9, `${e}`);
  }
  // Clamped, not wrapped.
  assertEquals(encodeTerrarium(100_000), [255, 255, 255]);
});

Deno.test("tile math: the tile of Monaco at zoom 13, and its Mercator extent", () => {
  assertEquals([lonToTileX(13, 7.42), latToTileY(13, 43.73)], [4264, 2987]);
  const [minX, minY, maxX, maxY] = mercatorExtent(13, 4264, 4265, 2987);
  const [x, y] = mercator(7.42, 43.73);
  assert(x > minX && x < maxX && y > minY && y < maxY);
  // Two tiles wide, one tile tall, 4892 m each at zoom 13.
  assert(Math.abs((maxX - minX) - 2 * 4891.97) < 0.01);
  assert(Math.abs((maxY - minY) - 4891.97) < 0.01);
});

Deno.test("the tile range covers the border plus 2 km, at every zoom", () => {
  const z13 = tileRange(BBOX, 13);
  // 0.1 degrees of longitude is 2.3 tiles; the margin adds a bit on both sides.
  assert(z13.x1 - z13.x0 + 1 >= 3 && z13.x1 - z13.x0 + 1 <= 6);
  assert(z13.y1 - z13.y0 + 1 >= 3 && z13.y1 - z13.y0 + 1 <= 6);
  assert(tileRange(BBOX, 8).x1 - tileRange(BBOX, 8).x0 <= 1);
  // Clamped at the edge of the world.
  const edge = tileRange([179.99, 0, 180, 0.01], 8);
  assertEquals(edge.x1, 255);
});

Deno.test("GLO-30 tile names", () => {
  assertEquals(glo30Name(43, 7), "Copernicus_DSM_COG_10_N43_00_E007_00_DEM");
  assertEquals(glo30Name(-1, -73), "Copernicus_DSM_COG_10_S01_00_W073_00_DEM");
  assertEquals(
    glo30Cells([6.9999, 43.7, 7.0001, 43.8]).map((c) => c.lon).sort(),
    [6, 7],
  );
  assertEquals(glo30Cells(BBOX), [{ lat: 43, lon: 7 }]);
});

Deno.test("source tiles: found, missing (open ocean) and failing", async () => {
  const name = glo30Name(43, 7);
  const url = `https://dem.test/${name}/${name}.tif`;
  const found = await findDemSources(
    "https://dem.test",
    [...BBOX],
    fakeFetch({ [url]: new Uint8Array(1) }),
  );
  assertEquals(found, [url]);
  // 404: no tile over the sea.
  assertEquals(
    await findDemSources("https://dem.test", [...BBOX], fakeFetch({})),
    [],
  );
  const failing =
    (() =>
      Promise.resolve(new Response("no", { status: 503 }))) as typeof fetch;
  const error = await assertRejects(
    () => findDemSources("https://dem.test", [...BBOX], failing),
    BuildFailure,
  );
  assertEquals(error.code, "source.unavailable");
  assertEquals(error.params, { source: "dem", status: 503 });
});

Deno.test("source tiles in a directory", async () => {
  const dir = await Deno.makeTempDir();
  try {
    assertEquals(await findDemSources(dir, [...BBOX]), []);
    const name = glo30Name(43, 7);
    await Deno.mkdir(`${dir}/${name}`);
    await Deno.writeTextFile(`${dir}/${name}/${name}.tif`, "x");
    assertEquals(await findDemSources(dir, [...BBOX]), [
      `${dir}/${name}/${name}.tif`,
    ]);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("the DEM is Terrarium PNG tiles at zoom 8 to 13 and reads back bilinearly", async () => {
  const tools = new FakeTools();
  const zoomsSeen: number[] = [];
  const result = await buildDem({
    bbox: [...BBOX],
    sources: ["tile.tif"],
    tools,
    scratchDir: "/unused",
    onZoom: (z) => zoomsSeen.push(z),
  });
  assertEquals(zoomsSeen, [13, 12, 11, 10, 9, 8]);
  assert(result.hasSource);
  const z13 = tileRange(BBOX, 13);
  assertEquals(
    result.zooms[13],
    (z13.x1 - z13.x0 + 1) * (z13.y1 - z13.y0 + 1),
  );
  assertEquals(
    Object.values(result.zooms).reduce((a, b) => a + b, 0),
    result.tileCount,
  );

  const dem = await PmtilesReader.open(result.archive);
  const header = await dem.header();
  assertEquals([header.minZoom, header.maxZoom], [8, 13]);
  assertEquals(header.tileType, 2);
  assertEquals(header.tileCount, result.tileCount);
  // The bounds contain the border and reach about 2 km beyond.
  assert(header.bounds[0] < 7.4 && header.bounds[1] < 43.7);
  assert(header.bounds[2] > 7.5 && header.bounds[3] > 43.8);
  assertEquals(header.metadata.encoding, "terrarium");
  assert(String(header.metadata.attribution).includes("Copernicus"));

  // Bilinear sampling of zoom 13 reproduces the source to within the 0.25 m step.
  for (
    const [lon, lat] of [[7.45, 43.75], [7.401, 43.701], [7.499, 43.799], [
      7.4237,
      43.7611,
    ]]
  ) {
    const [x, y] = mercator(lon!, lat!);
    const e = await demElevationAt(dem, lon!, lat!);
    assert(
      Math.abs(e - fakeElevationM(x, y)) <= DEM_STEP_M / 2 + 0.01,
      `${lon},${lat}: ${e} vs ${fakeElevationM(x, y)}`,
    );
  }
  // Outside the tiles there is no value.
  assert(Number.isNaN(await demElevationAt(dem, 7.9, 43.75)));
});

Deno.test("with no source tile the DEM is flat sea level", async () => {
  const result = await buildDem({
    bbox: [...BBOX],
    sources: [],
    tools: new FakeTools(),
    scratchDir: "/unused",
  });
  assertEquals(result.hasSource, false);
  assertEquals([result.minElevationM, result.maxElevationM], [0, 0]);
  const dem = await PmtilesReader.open(result.archive);
  assertEquals(await demElevationAt(dem, 7.45, 43.75), 0);
  // Every tile is the same picture, so it is stored once.
  assertEquals((await dem.header()).contentCount, 1);
});
