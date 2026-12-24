import { assert, assertEquals } from "@std/assert";
import {
  MapBundle,
  MapManifest,
  validateLayerProperties,
} from "@jetlag/geo/format";
import type { BuildEventBody, BuildInputs } from "@jetlag/maps-protocol";
import { objectKey, runBuild } from "../build.ts";
import { MemoryStore } from "../store.ts";
import {
  FakeFeatureTools,
  makeDeps,
  TEST_INPUTS,
  testRequest,
} from "../testing.ts";
import { boundary, line, node, osmSeq, square } from "./fixtures.ts";
import { type candidatesFile, queueSize } from "./output.ts";
import { readSeq } from "./seq.ts";
import { runFeatureStep, withLandCoverage } from "./step.ts";

const POI = [
  node(1, { tourism: "museum", name: "Musée A" }, 7.42, 43.73),
  node(2, { tourism: "museum" }, 7.43, 43.73),
  square(3, { leisure: "park", name: "Parc" }, 7.44, 43.74, 0.004),
  line(4, { railway: "rail", highspeed: "yes", name: "LGV" }, [
    [7.41, 43.71],
    [7.42, 43.72],
    [7.43, 43.72],
  ]),
  node(5, { railway: "station", name: "Gare" }, 7.45, 43.75),
];

// A country, two states, three municipalities; only the country is named by ISO code.
const ADMIN = [
  boundary(1, 2, "Land", 7.3, 43.6, 0.3, { "ISO3166-1:alpha2": "XX" }),
  boundary(10, 4, "Nord", 7.4, 43.75, 0.1),
  boundary(11, 4, "Süd", 7.4, 43.7, 0.05),
  boundary(30, 8, "Ort A", 7.41, 43.71, 0.02),
  boundary(31, 8, "Ort B", 7.45, 43.71, 0.02),
  boundary(32, 8, "Ort C", 7.45, 43.76, 0.02),
];

async function scratch(): Promise<string> {
  return await Deno.makeTempDir({ prefix: "maps-features-" });
}

function setup(inputs: Partial<BuildInputs> = {}) {
  const tools = new FakeFeatureTools();
  tools.poi = osmSeq(POI);
  tools.admin = osmSeq(ADMIN);
  return {
    tools,
    inputs: { ...TEST_INPUTS, basemapMaxZoom: 15, ...inputs } as BuildInputs,
    store: new MemoryStore(),
    progress: [] as string[],
  };
}

const fgbRows = async (path: string) => {
  const text = await Deno.readTextFile(path);
  const [header, ...rest] = text.split("\n");
  const tmp = `${path}.seq`;
  await Deno.writeTextFile(tmp, rest.join("\n"));
  const rows = [];
  for await (const f of readSeq(tmp)) rows.push(f);
  return { header: header!, rows };
};

Deno.test("categories, divisions and layer files from a small map", async () => {
  const work = await scratch();
  try {
    const s = setup();
    const result = await runFeatureStep({
      inputs: s.inputs,
      source: "unused.osm.pbf",
      work,
      store: s.store,
      tools: s.tools,
      progress: (code) => s.progress.push(code),
    });
    const byKey = Object.fromEntries(result.categories.map((c) => [c.key, c]));
    assertEquals(
      byKey.museum!.candidates.map((c) => [c.id, c.status]),
      [["osm:n1", "included"], ["osm:n2", "queue"]],
    );
    assertEquals(byKey.park!.candidates[0]!.status, "included");
    assertEquals(byKey.rail_station!.candidates.length, 1);
    assertEquals(queueSize(result), 1);
    assertEquals(result.country, "XX");
    // XX is not in the defaults table: the generic list was used and is flagged.
    assertEquals(result.genericAdminDefaults, true);
    assertEquals(
      result.divisions.map((d) => [d.level, d.applicable, d.count]),
      [[1, true, 2], [2, false, 0], [3, true, 3], [4, false, 0]],
    );
    assert(result.divisions[0]!.fromDefault);

    // The division borders get the level 1 polygons, and none for level 2 (no divisions).
    assertEquals(Object.keys(result.adminBorderSources), ["1"]);
    const sources = [];
    for await (const f of readSeq(result.adminBorderSources[1]!)) {
      sources.push(f.properties.id);
    }
    assertEquals(sources, ["osm:r10", "osm:r11"]);
    // The fast line, then the boundaries cut to the border and to the border plus a margin.
    assertEquals(s.tools.calls.filter((c) => c === "clip").length, 3);

    // Layer files: the three that have features, with properties of the format.
    assertEquals(
      result.layers.map((l) => [l.layer, l.features]),
      [["high_speed_line", 1], ["admin_division_1", 2], [
        "admin_division_3",
        3,
      ]],
    );
    const level1 = await fgbRows(
      result.layers.find((l) => l.layer === "admin_division_1")!.path,
    );
    assertEquals(level1.header, "fgb:admin_division_1");
    for (const row of level1.rows) {
      assertEquals(row.geometry.type, "MultiPolygon");
      assertEquals(
        validateLayerProperties("admin_division_1", row.properties).success,
        true,
      );
    }
    assertEquals(level1.rows.map((r) => r.properties.name), ["Nord", "Süd"]);
    const hsl = await fgbRows(
      result.layers.find((l) => l.layer === "high_speed_line")!.path,
    );
    assertEquals(hsl.rows[0]!.geometry.type, "MultiLineString");
    assertEquals(
      validateLayerProperties("high_speed_line", hsl.rows[0]!.properties)
        .success,
      true,
    );
    assert(s.progress.includes("features.admin.level.3"));
  } finally {
    await Deno.remove(work, { recursive: true });
  }
});

Deno.test("author rules replace the defaults, custom polygons are clipped like the rest", async () => {
  const work = await scratch();
  try {
    const s = setup({
      adminLevels: {
        "1": { name: "State", rules: [{ kind: "osmLevel", level: 4 }] },
        "2": {
          rules: [{
            kind: "custom",
            features: {
              type: "FeatureCollection",
              features: [{
                type: "Feature",
                properties: { name: "Mine" },
                geometry: {
                  type: "Polygon",
                  coordinates: [[
                    [7.4, 43.7],
                    [7.5, 43.7],
                    [7.5, 43.72],
                    [7.4, 43.72],
                    [7.4, 43.7],
                  ]],
                },
              }],
            },
          }],
        },
        "3": { rules: [{ kind: "osmRelations", ids: [31, 32] }] },
        "4": { rules: [{ kind: "none" }] },
      },
    });
    const result = await runFeatureStep({
      inputs: s.inputs,
      source: "unused.osm.pbf",
      work,
      store: s.store,
      tools: s.tools,
      progress: () => {},
    });
    assertEquals(result.genericAdminDefaults, false);
    assertEquals(
      result.divisions.map((d) => [d.level, d.applicable, d.count, d.name]),
      [
        [1, true, 2, "State"],
        [2, true, 1, undefined],
        [3, true, 2, undefined],
        [4, false, 0, undefined],
      ],
    );
    assert(result.divisions.every((d) => !d.fromDefault));
    const custom = await fgbRows(
      result.layers.find((l) => l.layer === "admin_division_2")!.path,
    );
    assertEquals(custom.rows[0]!.properties.id, "custom:2:0:0");
    assertEquals(custom.rows[0]!.properties.name, "Mine");
    // The coverage is measured over land by the physical step: levels with
    // divisions hand it their polygons, and the step itself reports 0.
    assertEquals(Object.keys(result.adminCoverageSources), ["1", "2", "3"]);
    assertEquals(result.divisions.map((d) => d.coveragePct), [0, 0, 0, 0]);
    const covered = withLandCoverage(result, { 1: 100, 2: 40.5 });
    assertEquals(covered.divisions.map((d) => d.coveragePct), [
      100,
      40.5,
      0,
      0,
    ]);
  } finally {
    await Deno.remove(work, { recursive: true });
  }
});

Deno.test("disabled categories are not exported; with none enabled nothing is read", async () => {
  const work = await scratch();
  try {
    const categories = Object.fromEntries(
      [
        "commercial_airport",
        "high_speed_line",
        "rail_station",
        "mountain",
        "park",
        "amusement_park",
        "zoo",
        "aquarium",
        "golf_course",
        "museum",
        "movie_theater",
        "hospital",
        "library",
        "foreign_consulate",
        "post_office",
        "any_transit_stop",
        "bridge",
      ].map((k) => [k, { enabled: false }]),
    );
    const s = setup({ categories: categories as BuildInputs["categories"] });
    const result = await runFeatureStep({
      inputs: s.inputs,
      source: "unused.osm.pbf",
      work,
      store: s.store,
      tools: s.tools,
      progress: () => {},
    });
    assertEquals(s.tools.calls.filter((c) => c === "exportOsm:poi"), []);
    assert(
      result.categories.every((c) => !c.enabled && c.candidates.length === 0),
    );
    assertEquals(result.layers.map((l) => l.layer), [
      "admin_division_1",
      "admin_division_3",
    ]);
  } finally {
    await Deno.remove(work, { recursive: true });
  }
});

Deno.test("a build with features publishes layer files, a bundle with features and the candidates file", async () => {
  const deps = await makeDeps();
  try {
    deps.tools.features.poi = osmSeq(POI);
    deps.tools.features.admin = osmSeq(ADMIN);
    // The divisions of level 1 cover 40% of the land, those of level 3 all of it.
    deps.tools.landCoverage = { 1: 0.4 };
    const events: BuildEventBody[] = [];
    const summary = await runBuild(
      await testRequest(),
      deps,
      (e) => events.push(e),
    );

    const manifestBytes = deps.store.objects.get(
      objectKey(summary.manifestPath),
    )!;
    const manifest = MapManifest.parse(
      JSON.parse(new TextDecoder().decode(manifestBytes)),
    );
    const present = manifest.files.filter((f) =>
      f.status === "present" && f.role === "layer"
    ).map((f) => f.role === "layer" && f.layer);
    assertEquals(present, [
      "coastline",
      "international_border",
      "admin_border_1",
      "admin_division_1",
      "admin_division_3",
      "landmass",
      "high_speed_line",
      "body_of_water",
    ]);
    // Game data bytes now include the layer files.
    const sum = manifest.files.reduce(
      (n, f) =>
        n + (f.status === "present" && f.part === "gameData" ? f.bytes : 0),
      0,
    );
    assertEquals(manifest.sizes.gameDataBytes, sum);
    for (const f of manifest.files) {
      if (f.status === "present") {
        assert(deps.store.objects.has(objectKey(f.path)));
      }
    }

    const bundleFile = manifest.files.find((f) => f.role === "bundle")!;
    assert(bundleFile.status === "present");
    const stream = new Blob([
      deps.store.objects.get(objectKey(bundleFile.path))! as BlobPart,
    ]).stream().pipeThrough(new DecompressionStream("gzip"));
    const bundle = MapBundle.parse(
      JSON.parse(await new Response(stream).text()),
    );
    const museum = bundle.categories.find((c) => c.key === "museum")!;
    assertEquals(museum.features!.id, ["osm:n1"]);
    assertEquals(museum.options, { galleriesCount: false });
    assertEquals(bundle.stats.featureCounts.museum, 1);
    assertEquals(bundle.stats.featureCounts.park, 1);
    assertEquals(bundle.stats.featureCounts.high_speed_line, 1);
    assertEquals(
      bundle.divisions.map((d) => [d.level, d.applicable]),
      [[1, true], [2, false], [3, true], [4, false]],
    );
    assertEquals(bundle.divisions.map((d) => d.coveragePct), [40, 0, 100, 0]);

    // The candidates file sits next to the manifest, not in it.
    const key = [...deps.store.objects.keys()].find((k) =>
      k.endsWith(".candidates.json.gz")
    )!;
    assert(key.startsWith(`pm/${summary.mapVersionId}/`));
    assert(
      !manifest.files.some((f) =>
        f.status === "present" && f.path.endsWith(".candidates.json.gz")
      ),
    );
    const text = await new Response(
      new Blob([deps.store.objects.get(key)! as BlobPart]).stream()
        .pipeThrough(new DecompressionStream("gzip")),
    ).text();
    const file = JSON.parse(text) as ReturnType<typeof candidatesFile>;
    assertEquals(file.categories.museum!.counts, {
      included: 1,
      queue: 1,
      suggestion: 0,
      outside_border: 0,
    });
    assertEquals(file.mapVersionId, summary.mapVersionId);

    // Progress reports counts only.
    const codes = events.flatMap((e) =>
      e.type === "step.progress" ? [e.code] : []
    );
    assert(codes.includes("layers.features.review_queue"));
    assert(codes.includes("layers.features.category.museum"));
    // `publish` writes the manifest last of the artifacts. The pack follows.
    assert(deps.store.writes.at(-1)!.endsWith(".pack.json"));
    assert(deps.store.writes.at(-2)!.endsWith(".manifest.json"));
  } finally {
    await deps.cleanup();
  }
});

Deno.test("another category option is another version", async () => {
  const deps = await makeDeps();
  try {
    const a = await runBuild(await testRequest(), deps, () => {});
    const b = await runBuild(
      await testRequest({
        ...TEST_INPUTS,
        categories: { museum: { options: { galleriesCount: true } } },
      }),
      deps,
      () => {},
    );
    assert(a.mapVersionId !== b.mapVersionId);
  } finally {
    await deps.cleanup();
  }
});
