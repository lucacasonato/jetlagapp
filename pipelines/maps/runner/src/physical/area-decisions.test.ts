// Author decisions on coastline and water review items reach the layer
// scripts and the review of the build (MAP-06c). The scripts are text here;
// what DuckDB makes of them is for the self-test with the real tools.
import { assert, assertEquals } from "@std/assert";
import type { CurationDecision } from "@jetlag/maps-protocol";
import { makeDeps, TEST_INPUTS, type TestDeps } from "../testing.ts";
import { COASTLINE_WIDTH_M } from "./constants.ts";
import { aeqdProj, clipRegionOf, expandBbox } from "./geometry.ts";
import { buildPhysicalLayers, type PhysicalContext } from "./mod.ts";
import * as sql from "./sql.ts";

const region = clipRegionOf(TEST_INPUTS);
const params: sql.SqlParams = {
  proj: aeqdProj(region.bbox),
  region,
  frame: expandBbox(region.bbox, 50_000),
  widthM: COASTLINE_WIDTH_M,
};
const STAGES: sql.CoastStages = {
  water: "/work/coast-water.duckdb",
  zones: {
    "": "/work/coast-zone.duckdb",
    _lo: "/work/coast-zone_lo.duckdb",
    _hi: "/work/coast-zone_hi.duckdb",
  },
};
const NONE = { coastAccepted: [], coastRejected: [], waterAccepted: [] };

Deno.test("without decisions the coast is cut into pieces straight from the merged shore", () => {
  for (const p of [params, { ...params, verdicts: NONE }]) {
    const script = sql.coastlineSql(p, STAGES);
    assert(!script.includes("coast_edited"));
    assert(script.includes("FROM coast_merged WHERE ST_Length(g) > 0"));
    assert(!sql.waterSql(p).includes("water_review WHERE id IN"));
  }
});

Deno.test("rejected stretches are cut out of the coast, accepted ones are added", () => {
  const script = sql.coastlineSql({
    ...params,
    verdicts: {
      ...NONE,
      coastAccepted: ["rb1"],
      coastRejected: ["ra1", "ra2"],
    },
  }, STAGES);
  assert(script.includes("CREATE OR REPLACE TABLE coast_edited AS"));
  // The cut is the rejected stretches the rules include, with a margin.
  assert(script.includes("ST_Buffer(g, 2.0, 16)"));
  assert(script.includes("WHERE included AND id IN ('ra1', 'ra2')"));
  assert(script.includes("ST_Difference(m.g, c.g)"));
  // The added ones are stretches the rules leave out.
  assert(script.includes("WHERE NOT included AND id IN ('rb1')"));
  // The pieces and the layer come from the edited coast, after the review rows exist.
  assert(script.includes("FROM coast_edited WHERE ST_Length(g) > 0"));
  assert(
    script.indexOf("TABLE coast_review_m") <
      script.indexOf("TABLE coast_edited"),
  );
  assert(
    script.indexOf("TABLE coast_edited") <
      script.indexOf("TABLE coastline_out"),
  );
  // Only accepts: nothing is cut. Only rejects: nothing is added.
  const accept = sql.coastlineSql({
    ...params,
    verdicts: { ...NONE, coastAccepted: ["rb1"] },
  }, STAGES);
  assert(!accept.includes("ST_Difference(m.g, c.g)"));
  assert(accept.includes("SELECT g FROM coast_merged\nUNION ALL"));
  const reject = sql.coastlineSql({
    ...params,
    verdicts: { ...NONE, coastRejected: ["ra1"] },
  }, STAGES);
  assert(!reject.includes("UNION ALL\nSELECT g FROM coast_review_m"));
  // An id is data, not SQL.
  assert(
    sql.coastlineSql({
      ...params,
      verdicts: { ...NONE, coastRejected: ["r'; DROP TABLE x;--"] },
    }, STAGES).includes("'r''; DROP TABLE x;--'"),
  );
});

Deno.test("accepted water joins the layer, but only if it is a review item", () => {
  const script = sql.waterSql({
    ...params,
    verdicts: { ...NONE, waterAccepted: ["a246", "a247"] },
  });
  assert(
    script.includes(
      "w.id IN (SELECT id FROM water_review WHERE id IN ('a246', 'a247'))",
    ),
  );
  assert(
    script.indexOf("TABLE water_review") < script.indexOf("TABLE water_parts"),
  );
});

async function context(deps: TestDeps): Promise<PhysicalContext> {
  const source = `${deps.config.workDir}/source.osm.pbf`;
  await Deno.writeTextFile(source, "source");
  return {
    inputs: TEST_INPUTS,
    source,
    extractDate: "2026-12-22",
    work: deps.config.workDir,
    store: deps.store,
    tools: deps.tools,
    config: deps.config,
    now: deps.now,
    fetchFn: deps.fetchFn,
    progress: () => {},
  };
}

const LINE = JSON.stringify({
  type: "LineString",
  coordinates: [[7.41, 43.71], [7.42, 43.71]],
});
const STAMP = { by: "user_1", at: "2026-12-25T10:00:00Z" };
const decide = (
  id: string,
  action: "accept" | "reject",
  category: "coastline" | "body_of_water",
  target: string,
): CurationDecision => ({ ...STAMP, id, action, category, target });

Deno.test("decisions on coastline and water items change the layer scripts and are recorded on the review", async () => {
  const deps = await makeDeps();
  try {
    deps.tools.coastReviewRows = [
      { id: "ra1", included: true, lengthM: 900, geometry: LINE },
      { id: "rb1", included: false, lengthM: 1200, geometry: LINE },
    ];
    deps.tools.waterReviewRows = [
      { id: "a246", name: "Pond", areaM2: 400, lon: 7.45, lat: 43.75 },
      { id: "a248", name: "Pool", areaM2: 300, lon: 7.46, lat: 43.76 },
    ];
    const decisions = [
      decide("d1", "reject", "coastline", "ra1"),
      decide("d2", "accept", "coastline", "rb1"),
      decide("d3", "accept", "body_of_water", "osm:w123"),
      // The water is not a review item of this build.
      decide("d4", "accept", "body_of_water", "osm:w999"),
      // The stretch of coast is gone.
      decide("d5", "reject", "coastline", "r-gone"),
    ];
    const ctx = await context(deps);
    const result = await buildPhysicalLayers({
      ...ctx,
      inputs: { ...ctx.inputs, curation: { decisions } },
    });

    const coast = deps.tools.scripts.find((s) =>
      s.includes("CREATE OR REPLACE TABLE coast_edited")
    )!;
    assert(coast.includes("WHERE included AND id IN ('r-gone', 'ra1')"));
    assert(coast.includes("WHERE NOT included AND id IN ('rb1')"));
    const water = deps.tools.scripts.find((s) =>
      s.includes("TABLE water_parts")
    )!;
    assert(water.includes("WHERE id IN ('a1998', 'a246')"));

    assertEquals(
      result.review.coastline.map((c) => [c.id, c.decisions?.map((d) => d.id)]),
      [["ra1", ["d1"]], ["rb1", ["d2"]]],
    );
    assertEquals(
      result.review.bodyOfWater.map((
        w,
      ) => [w.ref, w.decisions?.map((d) => d.id)]),
      [["osm:w123", ["d3"]], ["osm:w124", undefined]],
    );
    assertEquals(result.orphans.map((o) => o.decisionId), ["d4", "d5"]);
  } finally {
    await deps.cleanup();
  }
});

Deno.test("without decisions the scripts do not edit the coast", async () => {
  const deps = await makeDeps();
  try {
    const result = await buildPhysicalLayers(await context(deps));
    assert(!deps.tools.scripts.some((s) => s.includes("coast_edited")));
    assertEquals(result.orphans, []);
  } finally {
    await deps.cleanup();
  }
});
