import { assert, assertEquals } from "@std/assert";
import { parseMapBundle } from "@jetlag/geo/format";
import {
  encodeBundle,
  encodeManifest,
  makeBundle,
  makeSnapshot,
  versionIdOf,
} from "./bundle.ts";
import { stepEntries, TEST_INPUTS } from "./testing.ts";

const AT = Temporal.Instant.from("2026-12-22T21:21:12Z");

Deno.test("the version id depends on inputs, snapshot and pipeline version", async () => {
  const snapshot = makeSnapshot(AT, "20261222");
  const id = await versionIdOf(TEST_INPUTS, snapshot);
  assertEquals(id, await versionIdOf({ ...TEST_INPUTS }, { ...snapshot }));
  assert(
    id !==
      await versionIdOf(
        TEST_INPUTS,
        makeSnapshot(AT.add({ hours: 1 }), "20261222"),
      ),
  );
  assert(
    id !==
      await versionIdOf(TEST_INPUTS, { ...snapshot, pipelineVersion: "99" }),
  );
  assert(
    id !== await versionIdOf(
      { ...TEST_INPUTS, border: { bbox: [7.4, 43.7, 7.5, 43.9] } },
      snapshot,
    ),
  );
});

Deno.test("the bundle is valid and its bytes depend only on the inputs", async () => {
  const snapshot = makeSnapshot(AT, "20261222");
  const id = await versionIdOf(TEST_INPUTS, snapshot);
  const a = await encodeBundle(makeBundle(TEST_INPUTS, snapshot, id));
  const b = await encodeBundle(makeBundle(TEST_INPUTS, snapshot, id));
  assertEquals(a.sha256, b.sha256);
  assertEquals(a.path, `maps/pm/${id}/${a.sha256}.json.gz`);

  const bundle = makeBundle(TEST_INPUTS, snapshot, id);
  assertEquals(parseMapBundle(JSON.parse(JSON.stringify(bundle))), bundle);
  assertEquals(bundle.bbox, [7_400_000, 43_700_000, 7_500_000, 43_800_000]);
  // About 8 km x 11 km.
  assert(bundle.border.areaM2 > 80e6 && bundle.border.areaM2 < 90e6);
});

Deno.test("the manifest lists the bundle and the basemap and marks the rest absent", async () => {
  const snapshot = makeSnapshot(AT, "20261222");
  const id = await versionIdOf(TEST_INPUTS, snapshot);
  const bundle = makeBundle(TEST_INPUTS, snapshot, id);
  const bundleFile = await encodeBundle(bundle);
  const manifest = await encodeManifest({
    mapVersionId: id,
    snapshot,
    bundle,
    bundleFile,
    basemapFile: {
      path: `maps/pm/${id}/${"c".repeat(64)}.pmtiles`,
      sha256: "c".repeat(64),
      bytes: 10,
    },
    basemapMaxZoom: 15,
  });
  assertEquals(
    manifest.manifest.files.filter((f) => f.status === "present").map((f) =>
      f.id
    ),
    ["bundle", "basemap"],
  );
  assertEquals(manifest.manifest.sizes.gameDataBytes, bundleFile.bytes);
  assert(manifest.path.endsWith(`${manifest.sha256}.manifest.json`));
});

Deno.test("a manifest takes the files and reasons the build reports", async () => {
  const snapshot = makeSnapshot(AT, "20261222");
  const id = await versionIdOf(TEST_INPUTS, snapshot);
  const bundle = makeBundle(TEST_INPUTS, snapshot, id);
  const bundleFile = await encodeBundle(bundle);
  const sha = "d".repeat(64);
  const manifest = await encodeManifest({
    mapVersionId: id,
    snapshot,
    bundle,
    bundleFile,
    basemapFile: {
      path: `maps/pm/${id}/${"c".repeat(64)}.pmtiles`,
      sha256: "c".repeat(64),
      bytes: 10,
    },
    basemapMaxZoom: 15,
    files: {
      "layer:coastline": {
        status: "present",
        path: `maps/pm/${id}/${sha}.fgb`,
        sha256: sha,
        bytes: 1_000,
      },
      "layer:body_of_water": { status: "absent", reason: "no water" },
      dem: {
        status: "present",
        path: `maps/pm/${id}/${"e".repeat(64)}.pmtiles`,
        sha256: "e".repeat(64),
        bytes: 5_000,
      },
    },
  });
  const files = manifest.manifest.files;
  assertEquals(
    files.filter((f) => f.status === "present").map((f) => f.id),
    ["bundle", "layer:coastline", "dem", "basemap"],
  );
  const water = files.find((f) => f.id === "layer:body_of_water")!;
  assert(water.status === "absent" && water.reason === "no water");
  // Roles stay what the format says.
  assertEquals(
    files.find((f) => f.id === "layer:coastline")?.role,
    "layer",
  );
  assertEquals(files.find((f) => f.id === "dem")?.role, "dem");
  // Game data is the bundle and the layer files, not the basemap.
  assertEquals(
    manifest.manifest.sizes.gameDataBytes,
    bundleFile.bytes + 1_000 + 5_000,
  );
});

Deno.test("the physical result changes the bundle's counts, validation and credits", async () => {
  const snapshot = makeSnapshot(AT, "20261222");
  const id = await versionIdOf(TEST_INPUTS, snapshot);
  const withDem = makeBundle(TEST_INPUTS, snapshot, id, undefined, undefined, {
    featureCounts: { coastline: 7, street: 99 },
    demHasSource: true,
  });
  assertEquals(withDem.stats.featureCounts.coastline, 7);
  assertEquals(withDem.stats.featureCounts.street, 99);
  assertEquals(withDem.stats.featureCounts.museum, 0);
  assert(withDem.attribution.some((a) => a.kind === "dem"));
  assertEquals(stepEntries(withDem.validation).map((v) => v.code), [
    "NO_STATIONS",
  ]);

  const flat = makeBundle(TEST_INPUTS, snapshot, id, undefined, undefined, {
    featureCounts: {},
    demHasSource: false,
  });
  assertEquals(stepEntries(flat.validation).map((v) => v.code), [
    "NO_STATIONS",
    "DEM_MISSING",
  ]);
  assert(!flat.attribution.some((a) => a.kind === "dem"));
});
