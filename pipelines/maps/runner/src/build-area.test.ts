// MAP-04d: a build clips by the border the author drew, its cut-outs and the
// exclusion zones. The fixture is the Monaco map of `build.test.ts`: three
// stations, Central (7.42, 43.73), Marina (7.41, 43.72) and Hill Top
// (7.44001, 43.75001), in the box [7.4, 43.7, 7.5, 43.8].
import { MapBundle, MapManifest, unpackCoords } from "@jetlag/geo/format";
import type { BuildInputs } from "@jetlag/maps-protocol";
import { assert, assertEquals } from "@std/assert";
import { objectKey, runBuild } from "./build.ts";
import {
  makeDeps,
  TEST_INPUTS,
  type TestDeps,
  testRequest,
} from "./testing.ts";

async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(
    new DecompressionStream("gzip"),
  );
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

const SQUARE = [[7.4, 43.7], [7.5, 43.7], [7.5, 43.8], [7.4, 43.8]] as [
  number,
  number,
][];
const around = ([lon, lat]: [number, number], r: number) =>
  [
    [lon - r, lat - r],
    [lon + r, lat - r],
    [lon + r, lat + r],
    [lon - r, lat + r],
  ] as [number, number][];

const CENTRAL: [number, number] = [7.42, 43.73];
const MARINA: [number, number] = [7.41, 43.72];

function build(overrides: Partial<BuildInputs>, deps?: TestDeps) {
  return (async () => {
    const own = deps ?? await makeDeps();
    try {
      const summary = await runBuild(
        await testRequest({ ...TEST_INPUTS, ...overrides }),
        own,
        () => {},
      );
      const manifest = MapManifest.parse(
        JSON.parse(
          new TextDecoder().decode(
            own.store.objects.get(objectKey(summary.manifestPath))!,
          ),
        ),
      );
      const file = manifest.files.find((f) => f.role === "bundle")!;
      assert(file.status === "present");
      const bundle = MapBundle.parse(
        JSON.parse(
          new TextDecoder().decode(
            await gunzip(own.store.objects.get(objectKey(file.path))!),
          ),
        ),
      );
      const names = bundle.stations.name.map((i) => bundle.strings[i]!)
        .toSorted();
      return { summary, bundle, names, deps: own, file };
    } finally {
      if (deps === undefined) await own.cleanup();
    }
  })();
}

const BASE_NAMES = ["Fixture Central", "Fixture Marina", "Hill Top"];

Deno.test("no drawn border: the box is the border, as before", async () => {
  const { bundle, names, summary } = await build({});
  assertEquals(names, BASE_NAMES);
  assertEquals(summary.stationCount, 3);
  assertEquals(bundle.border.polygons.length, 1);
  assertEquals(bundle.border.polygons[0]!.rings.length, 1);
  assertEquals(unpackCoords(bundle.border.polygons[0]!.rings[0]!), [
    [7_400_000, 43_700_000],
    [7_500_000, 43_700_000],
    [7_500_000, 43_800_000],
    [7_400_000, 43_800_000],
  ]);
  assertEquals(bundle.exclusions, []);
  assertEquals(bundle.rules.featuresInExclusionsCount, true);
  const codes = bundle.validation.map((v) => v.code);
  for (
    const code of [
      "BORDER_INVALID",
      "STATION_OUTSIDE_BORDER",
      "STATION_IN_EXCLUSION",
    ] as const
  ) assert(!codes.includes(code));
});

Deno.test("a drawn border removes the stations outside it", async () => {
  // A triangle in the south-west corner: Hill Top, in the north, is outside.
  const { bundle, names, summary } = await build({
    border: {
      bbox: [7.4, 43.7, 7.5, 43.8],
      shapes: [{
        id: "b1",
        mode: "add",
        ring: [[7.4, 43.7], [7.5, 43.7], [7.4, 43.74]],
      }],
    },
  });
  assertEquals(names, ["Fixture Central", "Fixture Marina"]);
  assertEquals(summary.stationCount, 2);
  // The border in the bundle is the triangle, and its area is a fifth of the box.
  assertEquals(bundle.border.polygons.length, 1);
  assertEquals(bundle.border.polygons[0]!.rings[0]!.length, 6);
  const box = (await build({})).bundle.border.areaM2;
  assert(Math.abs(bundle.border.areaM2 / box - 0.2) < 0.01);
  const dropped = bundle.validation.find((v) =>
    v.code === "STATION_OUTSIDE_BORDER"
  )!;
  assertEquals(dropped.severity, "info");
  assertEquals(dropped.params, { count: 1 });
  // The box of the build is still the box: the sources and the basemap use it.
  assertEquals(bundle.bbox, [7_400_000, 43_700_000, 7_500_000, 43_800_000]);
});

Deno.test("a cut-out removes the stations inside it, and is a hole in the bundle's border", async () => {
  const { bundle, names, summary } = await build({
    border: {
      bbox: [7.4, 43.7, 7.5, 43.8],
      shapes: [
        { id: "b1", mode: "add", ring: SQUARE },
        { id: "c1", mode: "subtract", ring: around(MARINA, 0.002) },
      ],
    },
  });
  // Marina and its platform are one station: gone with the cut-out.
  assertEquals(names, ["Fixture Central", "Hill Top"]);
  assertEquals(summary.stationCount, 2);
  assertEquals(bundle.border.polygons.length, 1);
  assertEquals(bundle.border.polygons[0]!.rings.length, 2);
  assertEquals(
    bundle.validation.find((v) => v.code === "STATION_OUTSIDE_BORDER")!.params,
    { count: 1 },
  );
  // The line between Central and Marina lost a stop: no pattern is left.
  assertEquals(bundle.patterns.line, []);
});

Deno.test("an exclusion zone removes the stations in it and goes into the bundle with its label", async () => {
  const base = await build({});
  const centralId = base.bundle.stations.id[
    base.bundle.stations.name.findIndex((i) =>
      base.bundle.strings[i] === "Fixture Central"
    )
  ]!;
  const { bundle, names, deps } = await build({
    exclusions: [{
      id: "zone-1",
      ring: around(CENTRAL, 0.002),
      label: "Construction site",
    }],
  });
  assertEquals(names, ["Fixture Marina", "Hill Top"]);
  const excluded = bundle.validation.find((v) =>
    v.code === "STATION_IN_EXCLUSION"
  )!;
  assertEquals(excluded.severity, "info");
  assertEquals(excluded.params, { count: 1 });
  assertEquals(excluded.featureRefs, [centralId]);
  assertEquals(bundle.exclusions.length, 1);
  const zone = bundle.exclusions[0]!;
  assertEquals(zone.id, "zone-1");
  assertEquals(bundle.strings[zone.name], "Construction site");
  assertEquals(zone.polygons.length, 1);
  assertEquals(zone.polygons[0]!.rings.length, 1);
  // The inputs have no time windows: the zone is always on.
  assertEquals(zone.windows, undefined);
  // Features inside the zone count by default: nothing is cut out of the layers.
  assertEquals(bundle.rules.featuresInExclusionsCount, true);
  assert(
    !deps.tools.scripts.some((s) => s.includes("SELECT ST_Difference(border")),
  );
  assert(deps.tools.features.targets.every((t) => Array.isArray(t)));
});

Deno.test("features in an exclusion zone do not count when the map says so: layers are cut by the zone", async () => {
  const { bundle, deps } = await build({
    exclusions: [{ id: "zone-1", ring: around(CENTRAL, 0.002) }],
    featuresInExclusionsCount: false,
  });
  assertEquals(bundle.rules.featuresInExclusionsCount, false);
  assertEquals(bundle.exclusions.length, 1);
  assertEquals(bundle.exclusions[0]!.name, -1);
  assert(
    deps.tools.scripts.some((s) => s.includes("SELECT ST_Difference(border")),
  );
});

Deno.test("the layers are cut to the drawn border, the basemap to the box and 2 km", async () => {
  const { deps } = await build({
    border: {
      bbox: [7.4, 43.7, 7.5, 43.8],
      shapes: [{ id: "b1", mode: "add", ring: SQUARE.slice(0, 3) }],
    },
  });
  // The feature step cuts lines and divisions to the polygon, as WKT.
  const wkt = deps.tools.features.targets.filter((t) => !Array.isArray(t));
  assert(wkt.length > 0);
  for (const t of wkt) {
    assert((t as { wkt: string }).wkt.startsWith("MULTIPOLYGON (((7.4 43.7"));
  }
  // The physical layers read the same polygon.
  assert(
    deps.tools.scripts.some((s) => s.includes("MULTIPOLYGON (((7.4 43.7")),
  );
  // The basemap extract is the box of the border grown by 2 km.
  const [minLon, minLat, maxLon, maxLat] = deps.tools.basemapBbox!;
  assert(minLon < 7.4 && minLon > 7.4 - 0.05);
  assert(minLat < 43.7 && minLat > 43.7 - 0.05);
  assert(maxLon > 7.5 && maxLon < 7.5 + 0.05);
  assert(maxLat > 43.8 && maxLat < 43.8 + 0.05);
  // 2 km is about 0.018 degrees of latitude.
  assert(Math.abs((43.7 - minLat) - 2_000 / 110_574) < 0.0005);
});

Deno.test("a border that joins to nothing is BORDER_INVALID and the box is used", async () => {
  const { bundle, names } = await build({
    border: {
      bbox: [7.4, 43.7, 7.5, 43.8],
      shapes: [{ id: "c1", mode: "subtract", ring: around(MARINA, 0.002) }],
    },
  });
  assertEquals(names, BASE_NAMES);
  const invalid = bundle.validation.find((v) => v.code === "BORDER_INVALID")!;
  assertEquals(invalid.severity, "error");
});

Deno.test("the same drawn inputs make the same bundle, another border another version", async () => {
  const inputs: Partial<BuildInputs> = {
    border: {
      bbox: [7.4, 43.7, 7.5, 43.8],
      shapes: [
        { id: "b1", mode: "add", ring: SQUARE },
        { id: "c1", mode: "subtract", ring: around(MARINA, 0.002) },
      ],
    },
    exclusions: [{ id: "z", ring: around(CENTRAL, 0.001) }],
  };
  const a = await build(inputs);
  const b = await build(inputs);
  assertEquals(a.summary.manifestSha256, b.summary.manifestSha256);
  assertEquals(a.file.sha256, b.file.sha256);
  const plain = await build({});
  assert(plain.summary.mapVersionId !== a.summary.mapVersionId);
});
