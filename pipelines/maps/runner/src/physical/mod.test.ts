import { assert, assertEquals, assertRejects } from "@std/assert";
import { sha256Hex } from "@jetlag/geo/format";
import { BuildFailure } from "../errors.ts";
import {
  fakeFetch,
  makeDeps,
  TEST_DEM_URL,
  TEST_INPUTS,
  TEST_LAND_URL,
  type TestDeps,
} from "../testing.ts";
import {
  buildPhysicalLayers,
  coveragePctOf,
  osmRefOfAreaId,
  type PhysicalContext,
} from "./mod.ts";

async function context(
  deps: TestDeps,
  progress: [string, number | undefined][] = [],
): Promise<PhysicalContext> {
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
    adminBorderSources: { 1: `${deps.config.workDir}/admin1.geojsonseq` },
    adminCoverageSources: {
      1: `${deps.config.workDir}/cover1.geojsonseq`,
      3: `${deps.config.workDir}/cover3.geojsonseq`,
    },
    progress: (code, count) => progress.push([code, count]),
  };
}

Deno.test("builds the layer files and the DEM, in dependency order", async () => {
  const deps = await makeDeps();
  try {
    const progress: [string, number | undefined][] = [];
    const result = await buildPhysicalLayers(await context(deps, progress));

    assertEquals(result.artifacts.map((a) => a.id), [
      "layer:coastline",
      "layer:body_of_water",
      "layer:international_border",
      "layer:admin_border_1",
      "layer:landmass",
      "streets",
      "dem",
    ]);
    assertEquals(result.artifacts.map((a) => a.ext), [
      "fgb",
      "fgb",
      "fgb",
      "fgb",
      "fgb",
      "fgb",
      "pmtiles",
    ]);
    // Game level 2 has no divisions: no file, and the manifest says why.
    assertEquals(result.absent, [{
      id: "layer:admin_border_2",
      reason: "no divisions at this level",
    }]);
    for (const a of result.artifacts) {
      const bytes = await Deno.readFile(a.path);
      assertEquals(a.bytes, bytes.length);
      assertEquals(a.sha256, await sha256Hex(bytes));
    }
    assertEquals(result.featureCounts, {
      coastline: 2,
      body_of_water: 2,
      international_border: 2,
      admin_border_1: 2,
      admin_border_2: 0,
      landmass: 2,
      street: 2,
    });
    assert(result.demHasSource);

    // Land first, then the OSM objects, then the layers, then the DEM.
    const codes = progress.map(([code]) => code);
    assertEquals(codes.slice(0, 11), [
      "layers.land",
      "layers.osm",
      "layers.coastline",
      "layers.body_of_water",
      "layers.international_border",
      "layers.admin_border_1",
      "layers.landmass",
      "layers.streets",
      "layers.review.coastline",
      "layers.review.body_of_water",
      "layers.dem_sources",
    ]);
    assertEquals(codes.slice(11), [
      "layers.dem_z13",
      "layers.dem_z12",
      "layers.dem_z11",
      "layers.dem_z10",
      "layers.dem_z9",
      "layers.dem_z8",
    ]);

    // Water from a frame that keeps lakes whole; borders and streets from a smaller cut.
    assertEquals(
      deps.tools.calls.filter((c) => c === "extract" || c === "cutLand"),
      ["cutLand", "extract", "extract"],
    );
    assertEquals(deps.tools.calls.filter((c) => c === "osmExport").length, 3);

    // The setup script comes first, then the coastline's stages (the water
    // and the three width tests in their own databases), then each layer's
    // script, count and export.
    const [setup, prepare, ...rest] = deps.tools.scripts;
    assert(setup!.includes("CREATE OR REPLACE TABLE region"));
    assert(prepare!.includes("CREATE OR REPLACE TABLE water_coarse"));
    const stages = rest.slice(0, 4);
    assertEquals(
      stages.filter((s) => s.includes("TABLE water_all AS")).length,
      1,
    );
    assertEquals(
      stages.filter((s) => s.includes("TABLE opened_parts AS")).length,
      3,
    );
    assert(rest[4]!.includes("coastline_out"));
    assert(deps.tools.scripts.some((s) => s.includes("FROM streets_out")));
    // The database and the land file are not left behind in the artifacts list.
    assert(!result.artifacts.some((a) => a.path.endsWith(".duckdb")));
  } finally {
    await deps.cleanup();
  }
});

Deno.test("division coverage is measured over land inside the border", async () => {
  const deps = await makeDeps();
  try {
    deps.tools.landCoverage = { 1: 0.4, 3: 1 };
    const result = await buildPhysicalLayers(await context(deps));
    // Levels with polygons get a coverage, the others none.
    assertEquals(result.adminCoverage, { 1: 40, 3: 100 });
    const [script, query] = deps.tools.scripts.filter((s) =>
      s.includes("admin_cover_")
    );
    // Divisions, land and border meet; the total is the land inside the border, not the border.
    assert(script!.includes("ST_Intersection(l.g, r.border)"));
    assert(query!.includes("ST_Area(w.g)"));
    assert(script!.includes("cover1.geojsonseq"));
    assert(script!.includes("cover3.geojsonseq"));
    assert(!script!.includes("cover2.geojsonseq"));
  } finally {
    await deps.cleanup();
  }
});

Deno.test("no division polygons: no coverage query", async () => {
  const deps = await makeDeps();
  try {
    const ctx = await context(deps);
    const result = await buildPhysicalLayers({
      ...ctx,
      adminCoverageSources: {},
    });
    assertEquals(result.adminCoverage, {});
    assert(!deps.tools.scripts.some((s) => s.includes("admin_cover_")));
  } finally {
    await deps.cleanup();
  }
});

Deno.test("coverage is a percentage with one decimal, 0 without land", () => {
  assertEquals(coveragePctOf(1, 3), 33.3);
  assertEquals(coveragePctOf(2, 3), 66.7);
  assertEquals(coveragePctOf(5, 5), 100);
  // Rounding noise above the total does not give more than 100.
  assertEquals(coveragePctOf(5.000001, 5), 100);
  assertEquals(coveragePctOf(0, 5), 0);
  assertEquals(coveragePctOf(3, 0), 0);
  assertEquals(coveragePctOf(Number.NaN, 5), 0);
});

Deno.test("a layer without features is absent, with the reason, and not exported", async () => {
  const deps = await makeDeps();
  try {
    deps.tools.layerFeatures = 0;
    const result = await buildPhysicalLayers(await context(deps));
    assertEquals(result.artifacts.map((a) => a.id), ["dem"]);
    assertEquals(result.absent.map((a) => a.id), [
      "layer:admin_border_2",
      "layer:coastline",
      "layer:body_of_water",
      "layer:international_border",
      "layer:admin_border_1",
      "layer:landmass",
      "streets",
    ]);
    assert(result.absent.every((a) => a.reason.startsWith("no ")));
    assertEquals(result.featureCounts.coastline, 0);
    assert(!deps.tools.scripts.some((s) => s.includes("COPY (")));
  } finally {
    await deps.cleanup();
  }
});

Deno.test("OSM exports without features load as empty tables", async () => {
  const deps = await makeDeps();
  try {
    deps.tools.exportedFeatures = 0;
    await buildPhysicalLayers(await context(deps));
    const setup = deps.tools.scripts[0]!;
    assert(!setup.includes("read_json("));
    assertEquals(setup.split("WHERE false").length - 1, 3);
  } finally {
    await deps.cleanup();
  }
});

Deno.test("no elevation tile over the map: the DEM is flat and says so", async () => {
  const deps = await makeDeps({
    fetchFn: fakeFetch({
      [TEST_LAND_URL]: new TextEncoder().encode("land polygons"),
    }),
  });
  try {
    const result = await buildPhysicalLayers(await context(deps));
    assertEquals(result.demHasSource, false);
    assertEquals(result.artifacts.at(-1)!.id, "dem");
  } finally {
    await deps.cleanup();
  }
});

Deno.test("a layer file that is not what the format wants fails the build", async () => {
  const deps = await makeDeps();
  try {
    const duckdb = deps.tools.duckdb.bind(deps.tools);
    deps.tools.duckdb = async (run) => {
      const out = await duckdb(run);
      // Replace what the export wrote with something that is not FlatGeobuf.
      const target = /TO '([^']+\.fgb)'/.exec(run.script);
      if (target) await Deno.writeTextFile(target[1]!, "not a layer file");
      return out;
    };
    await assertRejects(
      async () => await buildPhysicalLayers(await context(deps)),
      Error,
      "not a FlatGeobuf file",
    );
  } finally {
    await deps.cleanup();
  }
});

Deno.test("an elevation source that fails is a source failure", async () => {
  const deps = await makeDeps({
    fetchFn: ((input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      return url === TEST_LAND_URL
        ? Promise.resolve(new Response("land"))
        : url === TEST_DEM_URL
        ? Promise.resolve(new Response("down", { status: 503 }))
        : fakeFetch({})(input, init);
    }) as typeof fetch,
  });
  try {
    const error = await assertRejects(
      async () => await buildPhysicalLayers(await context(deps)),
      BuildFailure,
    );
    assertEquals(error.code, "source.unavailable");
    assertEquals(error.params, { source: "dem", status: 503 });
  } finally {
    await deps.cleanup();
  }
});

Deno.test("review rows of the coastline and the water bodies reach the result", async () => {
  const deps = await makeDeps();
  try {
    deps.tools.coastReviewRows = [{
      id: "r1",
      included: false,
      lengthM: 1200,
      geometry: JSON.stringify({
        type: "LineString",
        coordinates: [[7.41, 43.71], [7.42, 43.71]],
      }),
    }];
    deps.tools.waterReviewRows = [
      { id: "a246", name: "Pond", areaM2: 400, lon: 7.45, lat: 43.75 },
      { id: "a247", name: null, areaM2: 250000, lon: 7.46, lat: 43.76 },
    ];
    const { review } = await buildPhysicalLayers(await context(deps));
    assertEquals(review.coastline, [{
      id: "r1",
      included: false,
      lengthM: 1200,
      widthRangeM: [1280, 1920],
      geometry: {
        type: "LineString",
        coordinates: [[7.41, 43.71], [7.42, 43.71]],
      },
    }]);
    assertEquals(review.bodyOfWater, [
      {
        id: "a246",
        ref: "osm:w123",
        name: "Pond",
        areaM2: 400,
        lonE6: 7_450_000,
        latE6: 43_750_000,
        confidence: "medium",
        signals: ["below_size_threshold"],
      },
      {
        id: "a247",
        ref: "osm:r123",
        areaM2: 250000,
        lonE6: 7_460_000,
        latE6: 43_760_000,
        confidence: "medium",
        signals: ["name_missing"],
      },
    ]);
  } finally {
    await deps.cleanup();
  }
});

Deno.test("area ids of osmium name ways 2n and relations 2n + 1", () => {
  assertEquals(osmRefOfAreaId("a246"), "osm:w123");
  assertEquals(osmRefOfAreaId("a247"), "osm:r123");
});
