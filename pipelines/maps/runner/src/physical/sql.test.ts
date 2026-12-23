// The scripts are text. These tests check that the parameters of the rules end
// up in them; the real behaviour is checked with DuckDB in `selftest.test.ts`.
import { assert, assertEquals } from "@std/assert";
import {
  COAST_CORNER_SHARE,
  COASTLINE_WIDTH_M,
  GREAT_LAKE_WIKIDATA,
} from "./constants.ts";
import {
  aeqdProj,
  clipRegionOf,
  expandBbox,
  type PolygonDeg,
} from "./geometry.ts";
import * as sql from "./sql.ts";
import { TEST_INPUTS } from "../testing.ts";

const region = clipRegionOf(TEST_INPUTS);
const params: sql.SqlParams = {
  proj: aeqdProj(region.bbox),
  region,
  frame: expandBbox(region.bbox, 50_000),
  widthM: COASTLINE_WIDTH_M,
};
const INPUTS = {
  landPath: "/work/land.fgb",
  waterFile: "/work/water.ndjson",
  bordersFile: "/work/borders.ndjson",
  streetsFile: "/work/streets.ndjson",
};

Deno.test("every script loads the extension and uses the map's projection", () => {
  for (
    const script of [
      sql.setupSql(params, INPUTS),
      sql.coastlineSql(params),
      sql.waterSql(params),
      sql.bordersSql(params),
      sql.streetsSql(params),
    ]
  ) {
    assert(script.startsWith("LOAD spatial;\nSET geometry_always_xy = true;"));
    assert(script.includes("+proj=aeqd +lat_0=43.75 +lon_0=7.45"));
    // Layer files are simplified to 1 m and rounded to 1e-6 degrees.
    assert(script.includes("ST_SimplifyPreserveTopology(g, 1.0)"));
    assert(script.includes("0.000001"));
  }
});

Deno.test("the coastline opens the water by half the width", () => {
  const script = sql.coastlineSql(params);
  // 1.6 km: erode by 800 m, then dilate by 800 m.
  assert(script.includes("ST_Buffer(ST_Buffer("));
  assert(script.includes(", -800, 16), 800, 16)"));
  // The shore within half the radius of the opened water still counts.
  assert(script.includes(`${800 * COAST_CORNER_SHARE}`));
  // Open sea is what reaches the edge of the frame, within one radius.
  assert(script.includes("ST_Boundary(r.frame), 801)"));
  for (const id of GREAT_LAKE_WIKIDATA) assert(script.includes(`'${id}'`));
  // A different width gives a different opening.
  assert(
    sql.coastlineSql({ ...params, widthM: 1609.344 }).includes(
      ", -804.672, 16), 804.672, 16)",
    ),
  );
});

Deno.test("layers are clipped to the border; exclusions only when they do not count", () => {
  const exclusion: PolygonDeg = [[[7.42, 43.72], [7.43, 43.72], [7.43, 43.73], [
    7.42,
    43.72,
  ]]];
  const counts = sql.setupSql(
    {
      ...params,
      region: {
        ...region,
        exclusions: [exclusion],
        featuresInExclusionsCount: true,
      },
    },
    INPUTS,
  );
  assert(!counts.includes("ST_Difference(border"));
  const cut = sql.setupSql(
    {
      ...params,
      region: {
        ...region,
        exclusions: [exclusion],
        featuresInExclusionsCount: false,
      },
    },
    INPUTS,
  );
  assert(cut.includes("ST_Difference(border, ST_MakeValid(to_m("));
  assert(cut.includes("ST_Difference(ST_Buffer(border, 1000.0)"));
  // Without exclusion zones there is nothing to cut.
  assert(!sql.setupSql(params, INPUTS).includes("ST_Difference(border"));
});

Deno.test("missing OSM files load as empty tables", () => {
  const script = sql.setupSql(params, {
    landPath: "/work/land.fgb",
    waterFile: null,
    bordersFile: null,
    streetsFile: null,
  });
  assertEquals(script.split("WHERE false").length - 1, 3);
  assert(!script.includes("read_json("));
});

Deno.test("streets exclude what cannot be walked, and need a name", () => {
  const script = sql.setupSql(params, INPUTS);
  assert(script.includes("'motorway'"));
  assert(script.includes("'construction'"));
  assert(script.includes("NULLIF(trim(properties->>'name'), '') IS NOT NULL"));
  assert(script.includes("'private'"));
  assert(
    sql.streetsSql(params).includes(
      "ST_ClusterDBSCAN(w.g, 0.5, 1) OVER (PARTITION BY w.name)",
    ),
  );
});

Deno.test("borders are admin level 2 on land, not at sea, not maritime, not disputed", () => {
  const setup = sql.setupSql(params, INPUTS);
  assert(setup.includes("properties->>'admin_level' = '2'"));
  const script = sql.bordersSql(params);
  assert(script.includes("coalesce(b.maritime, 'no') <> 'yes'"));
  assert(script.includes("coalesce(b.disputed, 'no') <> 'yes'"));
  assert(script.includes("ST_Intersection(b.g, l.g)"));
  // The coast is buffered by 2 m and cut out.
  assert(script.includes("2.0)"));
});

Deno.test("water bodies are named water polygons and the sea", () => {
  const script = sql.waterSql(params);
  assert(script.includes("w.name IS NOT NULL"));
  assert(script.includes("FROM coastal_water"));
  const setup = sql.setupSql(params, INPUTS);
  assert(setup.includes("'wastewater'"));
  assert(setup.includes("'swimming_pool'"));
});

Deno.test("export writes a FlatGeobuf with a spatial index and a declared geometry type", () => {
  const script = sql.exportSql(
    params,
    "coastline_out",
    ["id", "name"],
    "MULTILINESTRING",
    "coastline",
    "/work/coastline.fgb",
  );
  assert(script.includes("FROM coastline_out ORDER BY id"));
  assert(script.includes("DRIVER 'FlatGeobuf'"));
  assert(script.includes("GEOMETRY_TYPE 'MULTILINESTRING'"));
  assert(script.includes("SPATIAL_INDEX=YES"));
  assert(script.includes("SRS 'EPSG:4326'"));
  assertEquals(sql.countSql("t"), "SELECT count(*)::INTEGER AS n FROM t;");
});
