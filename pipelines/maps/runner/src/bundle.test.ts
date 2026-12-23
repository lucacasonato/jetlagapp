import { assert, assertEquals } from "@std/assert";
import { parseMapBundle } from "@jetlag/geo/format";
import {
  encodeBundle,
  encodeManifest,
  makeBundle,
  makeSnapshot,
  versionIdOf,
} from "./bundle.ts";
import { TEST_INPUTS } from "./testing.ts";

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
