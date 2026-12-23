import { assert, assertEquals, assertNotEquals } from "@std/assert";
import {
  deltaDecode,
  MapBundle,
  MapManifest,
  parseArtifactKey,
  sha256Hex,
  unpackCoords,
} from "@jetlag/geo/format";
import { generateSyntheticMap, gunzip, type SyntheticMap } from "./mod.ts";

const KB = 1024;
const MB = 1024 * KB;

const small = await generateSyntheticMap({ preset: "small", seed: 1 });
const japan = await generateSyntheticMap({ preset: "japan", seed: 1 });

function bundleFile(map: SyntheticMap) {
  const f = map.files.find((f) => f.key.endsWith(".json.gz"));
  assert(f);
  return f;
}

async function decodeBundle(map: SyntheticMap) {
  const json = new TextDecoder().decode(await gunzip(bundleFile(map).bytes));
  return MapBundle.parse(JSON.parse(json));
}

Deno.test("small map: bytes decode and validate against the schemas", async () => {
  const bundle = await decodeBundle(small);
  assertEquals(bundle.mapVersionId, small.manifest.mapVersionId);
  const manifestFile = small.files.find((f) =>
    f.key.endsWith(".manifest.json")
  )!;
  const manifest = MapManifest.parse(
    JSON.parse(new TextDecoder().decode(manifestFile.bytes)),
  );
  assertEquals(manifest, small.manifest);
});

Deno.test("japan map: bytes decode and validate against the schemas", async () => {
  const bundle = await decodeBundle(japan);
  assertEquals(bundle.stations.id.length, 8500);
  MapManifest.parse(japan.manifest);
});

Deno.test("files are content addressed and match the manifest", async () => {
  for (const map of [small, japan]) {
    for (const f of map.files) {
      const key = parseArtifactKey(f.key);
      assert(key, `bad key ${f.key}`);
      assertEquals(key.mapVersionId, map.manifest.mapVersionId);
      assertEquals(key.sha256, await sha256Hex(f.bytes));
    }
    const bundleEntry = map.manifest.files.find((f) => f.role === "bundle")!;
    assertEquals(bundleEntry.status, "present");
    if (bundleEntry.status === "present") {
      assertEquals(bundleEntry.path, bundleFile(map).key);
      assertEquals(bundleEntry.bytes, bundleFile(map).bytes.length);
    }
  }
});

Deno.test("manifest lists the layer files and other artifacts as absent", () => {
  const absent = small.manifest.files.filter((f) => f.status === "absent");
  const present = small.manifest.files.filter((f) => f.status === "present");
  assertEquals(present.length, 1);
  assert(absent.some((f) => f.role === "layer" && f.layer === "coastline"));
  for (
    const role of ["streets", "overlay_tiles", "dem", "geo_index", "basemap"]
  ) {
    assert(absent.some((f) => f.role === role), `missing ${role}`);
  }
});

Deno.test("generator is deterministic from the seed", async () => {
  const again = await generateSyntheticMap({ preset: "small", seed: 1 });
  assertEquals(again.files.map((f) => f.key), small.files.map((f) => f.key));
  for (let i = 0; i < again.files.length; i++) {
    assertEquals(again.files[i]!.bytes, small.files[i]!.bytes);
  }
  const japanAgain = await generateSyntheticMap({ preset: "japan", seed: 1 });
  assertEquals(japanAgain.manifest.mapVersionId, japan.manifest.mapVersionId);
  assertEquals(bundleFile(japanAgain).bytes, bundleFile(japan).bytes);
});

Deno.test("a different seed gives a different map", async () => {
  const other = await generateSyntheticMap({ preset: "small", seed: 2 });
  assertNotEquals(other.manifest.mapVersionId, small.manifest.mapVersionId);
  assertNotEquals(bundleFile(other).key, bundleFile(small).key);
});

Deno.test("size budgets from 02 §2.6", () => {
  assert(small.bundleBytes < 150 * KB, `small bundle ${small.bundleBytes}`);
  assert(japan.bundleBytes < 8 * MB, `japan bundle ${japan.bundleBytes}`);
  assertEquals(small.manifest.sizes.gameDataBytes, small.bundleBytes);
});

Deno.test("scale of the presets", () => {
  assertEquals(small.bundle.stats.stationCount, 80);
  const smallKm2 = small.bundle.stats.areaM2 / 1e6;
  assert(smallKm2 > 100 && smallKm2 < 200, `small area ${smallKm2}`);
  const japanKm2 = japan.bundle.stats.areaM2 / 1e6;
  assert(japanKm2 > 300_000 && japanKm2 < 450_000, `japan area ${japanKm2}`);
  assert(japan.bundle.patterns.line.length > 1000);
});

Deno.test("stations lie inside the border", () => {
  for (const map of [small, japan]) {
    const b = map.bundle;
    const ring = unpackCoords(b.border.polygons[0]!.rings[0]!);
    const lon = deltaDecode(b.stations.lonE6);
    const lat = deltaDecode(b.stations.latE6);
    for (let i = 0; i < lon.length; i++) {
      let inside = false;
      for (let a = 0, c = ring.length - 1; a < ring.length; c = a++) {
        const [xa, ya] = ring[a]!;
        const [xc, yc] = ring[c]!;
        if (
          ya > lat[i]! !== yc > lat[i]! &&
          lon[i]! < ((xc - xa) * (lat[i]! - ya)) / (yc - ya) + xa
        ) {
          inside = !inside;
        }
      }
      assert(inside, `station ${i} outside the border`);
    }
  }
});

Deno.test("small map exercises empty and disabled cases", () => {
  const a = small.bundle.questionAvailability;
  assertEquals(a["matching.aquarium"]?.state, "alwaysNull");
  assertEquals(a["matching.admin_4"]?.state, "disabled");
  assertEquals(a["radar.r1"]?.state, "available");
  assert(small.bundle.validation.some((v) => v.code === "CATEGORY_EMPTY"));
  assert(small.bundle.deckRecommendations.length > 0);
});
