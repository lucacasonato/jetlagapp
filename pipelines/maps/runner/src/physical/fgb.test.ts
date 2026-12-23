import { assert, assertEquals, assertThrows } from "@std/assert";
import {
  checkLayerFile,
  FgbError,
  readFgbHeader,
  readFgbHeaderOf,
} from "./fgb.ts";

const read = (name: string) =>
  Deno.readFileSync(new URL(`../../fixtures/${name}`, import.meta.url));

// The samples were written by DuckDB's GDAL copy, the way the pipeline writes layers.

Deno.test("the header of a line layer", () => {
  const header = readFgbHeader(read("sample-lines.fgb"));
  assertEquals(header.name, "sample");
  assertEquals(header.geometryType, "MultiLineString");
  assertEquals(header.featuresCount, 2);
  assertEquals(header.crsCode, 4326);
  assertEquals(header.columns, ["id", "name", "highway"]);
  // A packed R-tree, so bbox reads work over HTTP Range.
  assertEquals(header.indexNodeSize, 16);
  assertEquals(header.envelope.length, 4);
  assert(Math.abs(header.envelope[0]! - 7.4) < 1e-9);
  assert(Math.abs(header.envelope[3]! - 43.76) < 1e-9);
});

Deno.test("the header of a polygon layer", () => {
  const header = readFgbHeader(read("sample-polygons.fgb"));
  assertEquals(header.geometryType, "MultiPolygon");
  assertEquals(header.featuresCount, 2);
});

Deno.test("the layer checks name what is wrong", () => {
  const lines = readFgbHeader(read("sample-lines.fgb"));
  assertEquals(
    checkLayerFile(lines, {
      geometry: "MultiLineString",
      columns: ["id", "name"],
    }),
    [],
  );
  assertEquals(
    checkLayerFile(lines, { geometry: "MultiPolygon", columns: ["id"] }),
    ["geometry type is MultiLineString"],
  );
  assertEquals(
    checkLayerFile(lines, {
      geometry: "MultiLineString",
      columns: ["id", "lineId"],
    }),
    ["no column lineId"],
  );
  assertEquals(
    checkLayerFile({
      ...lines,
      indexNodeSize: 0,
      crsCode: 3857,
      featuresCount: 0,
    }, {
      geometry: "MultiLineString",
      columns: [],
    }),
    ["no spatial index", "crs is 3857", "no features"],
  );
});

Deno.test("files that are not FlatGeobuf are refused", () => {
  assertThrows(() => readFgbHeader(new Uint8Array(40)), FgbError);
  const truncated = read("sample-lines.fgb").subarray(0, 20);
  assertThrows(() => readFgbHeader(truncated), FgbError);
});

Deno.test("the header can be read from a file without reading the rest", async () => {
  const path = new URL("../../fixtures/sample-polygons.fgb", import.meta.url);
  assertEquals(
    await readFgbHeaderOf(path.pathname),
    readFgbHeader(read("sample-polygons.fgb")),
  );
});
