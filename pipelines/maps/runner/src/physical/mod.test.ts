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
import { buildPhysicalLayers, type PhysicalContext } from "./mod.ts";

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
    progress: (code, count) => progress.push([code, count]),
  };
}

Deno.test("builds the four layer files and the DEM, in dependency order", async () => {
  const deps = await makeDeps();
  try {
    const progress: [string, number | undefined][] = [];
    const result = await buildPhysicalLayers(await context(deps, progress));

    assertEquals(result.artifacts.map((a) => a.id), [
      "layer:coastline",
      "layer:body_of_water",
      "layer:international_border",
      "streets",
      "dem",
    ]);
    assertEquals(result.artifacts.map((a) => a.ext), [
      "fgb",
      "fgb",
      "fgb",
      "fgb",
      "pmtiles",
    ]);
    assertEquals(result.absent, []);
    for (const a of result.artifacts) {
      const bytes = await Deno.readFile(a.path);
      assertEquals(a.bytes, bytes.length);
      assertEquals(a.sha256, await sha256Hex(bytes));
    }
    assertEquals(result.featureCounts, {
      coastline: 2,
      body_of_water: 2,
      international_border: 2,
      street: 2,
    });
    assert(result.demHasSource);

    // Land first, then the OSM objects, then the layers, then the DEM.
    const codes = progress.map(([code]) => code);
    assertEquals(codes.slice(0, 7), [
      "layers.land",
      "layers.osm",
      "layers.coastline",
      "layers.body_of_water",
      "layers.international_border",
      "layers.streets",
      "layers.dem_sources",
    ]);
    assertEquals(codes.slice(7), [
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

    // The setup script comes first, then each layer's script, count and export.
    const [setup, coast] = deps.tools.scripts;
    assert(setup!.includes("CREATE OR REPLACE TABLE region"));
    assert(coast!.includes("coastline_out"));
    assert(deps.tools.scripts.some((s) => s.includes("FROM streets_out")));
    // The database and the land file are not left behind in the artifacts list.
    assert(!result.artifacts.some((a) => a.path.endsWith(".duckdb")));
  } finally {
    await deps.cleanup();
  }
});

Deno.test("a layer without features is absent, with the reason, and not exported", async () => {
  const deps = await makeDeps();
  try {
    deps.tools.layerFeatures = 0;
    const result = await buildPhysicalLayers(await context(deps));
    assertEquals(result.artifacts.map((a) => a.id), ["dem"]);
    assertEquals(result.absent.map((a) => a.id), [
      "layer:coastline",
      "layer:body_of_water",
      "layer:international_border",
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
