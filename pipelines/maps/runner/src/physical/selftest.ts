// Self-test of the physical layers with the real tools (in the image, or on a
// machine that has them). It builds the made-up fixture place
// (`fixtures/physical-fixtures.ts` describes it) and checks the layers.
import { MapBundle, MapManifest, parseArtifactKey } from "@jetlag/geo/format";
import {
  type BuildInputs,
  makeBuildRequest,
  TransitInputs,
} from "@jetlag/maps-protocol";
import { type BuildDeps, objectKey, runBuild } from "../build.ts";
import { PmtilesReader } from "./pmtiles.ts";
import { demElevationAt } from "./verify.ts";
import { ToolError, type Tools } from "../tools.ts";
import type { MemoryStore } from "../store.ts";

/** The fixture place: made up, around 7.45 E 43.75 N. */
export const PHYSICAL_INPUTS: BuildInputs = {
  region: "test/physical",
  extractDate: "2026-12-22",
  border: { bbox: [7.4, 43.7, 7.5, 43.8] },
  primaryTimeZone: "Europe/Monaco",
  basemapBuild: "20261222",
  basemapMaxZoom: 6,
  transit: TransitInputs.parse({}),
  // Level 4 is the sea south of the coast (y < -2000 m): over land it covers
  // only the island there, though it is a third of the border's area.
  adminLevels: {
    "4": {
      rules: [{
        kind: "custom",
        features: {
          type: "FeatureCollection",
          features: [{
            type: "Feature",
            properties: { name: "Sea" },
            geometry: {
              type: "Polygon",
              coordinates: [[
                [7.3, 43.65],
                [7.6, 43.65],
                [7.6, 43.732],
                [7.3, 43.732],
                [7.3, 43.65],
              ]],
            },
          }],
        },
      }],
    },
  },
};

const PROJ =
  "+proj=aeqd +lat_0=43.75 +lon_0=7.45 +datum=WGS84 +units=m +no_defs";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`physical self-test: ${message}`);
}

/** Builds the fixture place and checks every layer. The store must be a MemoryStore. */
export async function physicalSelftest(
  deps: BuildDeps & { store: MemoryStore; tools: Tools },
  log: (line: string) => void,
): Promise<void> {
  const { store, tools } = deps;
  const request = await makeBuildRequest("selftest-physical", PHYSICAL_INPUTS);
  const summary = await runBuild(request, deps, (body) => {
    log(JSON.stringify(body));
  });
  const manifest = MapManifest.parse(
    JSON.parse(
      new TextDecoder().decode(
        store.objects.get(objectKey(summary.manifestPath))!,
      ),
    ),
  );
  const dir = await Deno.makeTempDir({ prefix: "maps-selftest-physical-" });
  try {
    const fileOf = async (id: string): Promise<string> => {
      const file = manifest.files.find((f) => f.id === id);
      assert(file?.status === "present", `${id} is in the manifest`);
      assert(parseArtifactKey(file.path), `${id} has a content-addressed path`);
      const path = `${dir}/${id.replace(":", "_")}.${
        file.path.split(".").at(-1)
      }`;
      await Deno.writeFile(path, store.objects.get(objectKey(file.path))!);
      return path;
    };
    const query = async <T>(sql: string): Promise<T[]> => {
      try {
        const out = await tools.duckdb({
          database: `${dir}/query.duckdb`,
          json: true,
          script: `LOAD spatial; SET geometry_always_xy = true;
CREATE OR REPLACE TEMP MACRO to_m(g) AS ST_Transform(g, 'EPSG:4326', '${PROJ}', always_xy := true);
${sql}`,
        });
        return JSON.parse(out) as T[];
      } catch (error) {
        // Say what DuckDB said: this is a check, not a build.
        if (error instanceof ToolError) {
          throw new Error(`${error.message}: ${error.stderrTail}`);
        }
        throw error;
      }
    };
    const box = (x0: number, y0: number, x1: number, y1: number) =>
      `ST_MakeEnvelope(${x0}, ${y0}, ${x1}, ${y1})`;

    // Coastline: the sea shore and the bay, not the lagoon behind its narrow mouth.
    const coast = await fileOf("layer:coastline");
    const [lengths] = await query<
      { total: number; bay: number; lagoon: number }
    >(`SELECT sum(ST_Length(to_m(geom))) AS total,
      sum(ST_Length(ST_Intersection(to_m(geom), ${
      box(-3600, -1900, -400, 1100)
    }))) AS bay,
      sum(ST_Length(ST_Intersection(to_m(geom), ${
      box(1000, -400, 3600, 1600)
    }))) AS lagoon
      FROM ST_Read('${coast}')`);
    assert(
      lengths!.total > 17_000 && lengths!.total < 19_500,
      `coast length ${Math.round(lengths!.total)} m`,
    );
    assert(lengths!.bay > 8_500, `bay coast ${Math.round(lengths!.bay)} m`);
    assert(
      lengths!.lagoon < 50,
      `lagoon coast ${Math.round(lengths!.lagoon)} m`,
    );

    // Water: the named lake, no wastewater basin, and the sea.
    const water = await fileOf("layer:body_of_water");
    const names = await query<{ name: string | null }>(
      `SELECT name FROM ST_Read('${water}') ORDER BY id`,
    );
    assert(
      names.some((r) => r.name === "Fixture Lake"),
      "the lake is a water body",
    );
    assert(
      !names.some((r) => r.name === "Fixture Basin"),
      "a wastewater basin is not",
    );
    assert(names.some((r) => r.name === null), "the sea is a water body");

    // International border: the land way only.
    const borders = await fileOf("layer:international_border");
    const border = await query<{ id: string; length: number }>(
      `SELECT id, ST_Length(to_m(geom)) AS length FROM ST_Read('${borders}') ORDER BY id`,
    );
    assert(
      border.length === 1 && border[0]!.id === "w301",
      `borders ${JSON.stringify(border)}`,
    );
    assert(
      border[0]!.length > 7_900 && border[0]!.length < 8_300,
      `border length ${Math.round(border[0]!.length)} m`,
    );

    // Streets: two ways that touch are one street; a name apart is another.
    const streets = await fileOf("streets");
    const found = await query<{ id: string; name: string; highway: string }>(
      `SELECT id, name, highway FROM ST_Read('${streets}') ORDER BY id`,
    );
    assert(
      JSON.stringify(found.map((s) => [s.id, s.name, s.highway])) ===
        JSON.stringify([
          ["s401", "Fixture Street", "residential"],
          ["s403", "Fixture Street", "residential"],
          ["s404", "Fixture Path", "footway"],
        ]),
      `streets ${JSON.stringify(found)}`,
    );

    // Division borders: the line between the two level 4 divisions, along y = 2000.
    const adminBorders = await fileOf("layer:admin_border_1");
    const [adminLength] = await query<{ n: number; length: number }>(
      `SELECT count(*) AS n, sum(ST_Length(to_m(geom))) AS length FROM ST_Read('${adminBorders}')`,
    );
    assert(
      adminLength!.length > 7_900 && adminLength!.length < 8_200,
      `division border length ${Math.round(adminLength!.length)} m`,
    );
    assert(
      manifest.files.some((f) =>
        f.id === "layer:admin_border_2" && f.status === "absent"
      ),
      "level 2 has no borders",
    );

    // Landmass: the mainland with the island of the inland sea, and the sea island.
    const landmass = await fileOf("layer:landmass");
    const [lands] = await query<{ n: number; joined: number }>(
      `SELECT count(*) AS n, count(*) FILTER (WHERE
        ST_Contains(to_m(geom), ST_Point(2000, 4050)) AND
        ST_Contains(to_m(geom), ST_Point(0, 3000))) AS joined
       FROM ST_Read('${landmass}')`,
    );
    assert(
      lands!.n === 2 && lands!.joined === 1,
      `landmasses ${JSON.stringify(lands)}`,
    );

    // The review queues are in the candidates file next to the manifest.
    const gunzip = async (bytes: Uint8Array) =>
      new Uint8Array(
        await new Response(
          new Blob([bytes as BlobPart]).stream().pipeThrough(
            new DecompressionStream("gzip"),
          ),
        ).arrayBuffer(),
      );
    const candidatesKey = [...store.objects.keys()].find((k) =>
      k.startsWith(`pm/${summary.mapVersionId}/`) &&
      k.endsWith(".candidates.json.gz")
    );
    assert(candidatesKey, "there is a candidates file");
    const { review } = JSON.parse(
      new TextDecoder().decode(await gunzip(store.objects.get(candidatesKey)!)),
    ) as {
      review: {
        coastline: { included: boolean; lengthM: number }[];
        bodyOfWater: { ref: string; signals: string[] }[];
      };
    };
    const doubtful = review.coastline.filter((c) => c.lengthM > 1_000);
    assert(
      doubtful.length === 2 && doubtful.every((c) => !c.included),
      `coast review ${JSON.stringify(review.coastline)}`,
    );
    assert(
      JSON.stringify(
        review.bodyOfWater.map((w) => [w.ref, w.signals[0]]),
      ) === JSON.stringify([
        ["osm:w203", "below_size_threshold"],
        ["osm:w204", "name_missing"],
      ]),
      `water review ${JSON.stringify(review.bodyOfWater)}`,
    );

    // The feature index of the fixture's station, at (0, 1000): 500 m from the bay,
    // 1 km from the line between the divisions, 150 m up a slope of 5 m per 100 m.
    const bundleFile = manifest.files.find((f) => f.id === "bundle");
    assert(bundleFile?.status === "present", "the bundle is in the manifest");
    const bundle = MapBundle.parse(
      JSON.parse(
        new TextDecoder().decode(
          await gunzip(store.objects.get(objectKey(bundleFile.path))!),
        ),
      ),
    );
    const index = bundle.featureIndex;
    const dist = (layer: string) => index.nearest[layer]!.dCm[0]! / 100;
    assert(
      Math.abs(dist("coastline") - 500) < 2,
      `coast is ${dist("coastline")} m away`,
    );
    assert(
      Math.abs(dist("admin_border_1") - 1_000) < 2,
      `division border is ${dist("admin_border_1")} m away`,
    );
    assert(
      Math.abs(dist("international_border") - 2_000) < 2,
      `international border is ${dist("international_border")} m away`,
    );
    assert(index.nearest.high_speed_line!.feature[0] === -1, "no fast lines");
    const divisions = index.near.admin_division_1!;
    assert(
      divisions.start.join() === "0,2" &&
        JSON.stringify(divisions.dCm.map((d) => Math.round(d / 100))) ===
          "[1000,-1000]",
      `divisions near the station ${JSON.stringify(divisions)}`,
    );
    assert(index.near.landmass!.dCm[0]! < 0, "the station is on a landmass");
    const elevation = index.elev.centerDm[0]! / 10;
    assert(Math.abs(elevation - 150) < 3, `station is ${elevation} m up`);
    index.elev.radiiM.forEach((radius, k) => {
      const min = index.elev.minAbsDm[k]![0]! / 10;
      const max = index.elev.maxAbsDm[k]![0]! / 10;
      const slope = radius * 0.05;
      assert(
        min <= elevation - slope + 3 && min > elevation - slope - 6 &&
          max >= elevation + slope - 3 && max < elevation + slope + 6,
        `elevation over ${radius} m: ${min} to ${max} m`,
      );
    });

    // Division coverage is measured over land (02 §1.11): the states cover it
    // all, the sea polygon only the island, not the third of the border it spans.
    const coverage = (level: number) =>
      bundle.divisions.find((d) => d.level === level)!.coveragePct;
    assert(coverage(1) >= 99.5, `level 1 covers ${coverage(1)}% of the land`);
    assert(
      coverage(4) > 1 && coverage(4) < 2.5,
      `level 4 covers ${coverage(4)}% of the land`,
    );
    assert(coverage(2) === 0, "level 2 has no divisions");

    // DEM: sea level at sea, 5 m per 100 m inland (see the fixture).
    const dem = await PmtilesReader.open(
      new Uint8Array(await Deno.readFile(await fileOf("dem"))),
    );
    const at = (y: number) => 43.75 + y / 111_200;
    const sea = await demElevationAt(dem, 7.45, at(-4000));
    const inland = await demElevationAt(dem, 7.45, at(3000));
    assert(Math.abs(sea) < 1, `sea level is ${sea} m`);
    assert(Math.abs(inland - 250) < 12, `inland is ${inland} m, not 250 m`);
    log(
      `physical selftest: coast ${Math.round(lengths!.total)} m (bay ${
        Math.round(lengths!.bay)
      } m, lagoon ${Math.round(lengths!.lagoon)} m), border ${
        Math.round(border[0]!.length)
      } m, sea ${sea.toFixed(1)} m, inland ${inland.toFixed(1)} m`,
    );
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
  log(`physical selftest ok: ${summary.mapVersionId}`);
}
