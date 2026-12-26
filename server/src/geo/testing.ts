// Test support: the golden map (packages/geo/test/golden) in the object store,
// the way the pipeline publishes a map version.
import {
  artifactKey,
  canonicalJson,
  type MapBundle,
  parseMapManifest,
  sha256Hex,
} from "@jetlag/geo/format";
import {
  fixture,
  fixtureText,
  physicalManifest,
} from "../../../packages/geo/src/test-support/files.ts";
import type { BlobStore } from "../drivers/blob.ts";
import {
  buildGoldenMap,
  type GoldenMap,
} from "../../../packages/geo/test/golden/map.ts";
import type { MapExtras } from "./maps.ts";

export { buildGoldenMap, type GoldenMap };

async function gzip(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(
    new CompressionStream("gzip"),
  );
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Writes the bundle and its manifest under `maps/pm/{id}/`. Returns the manifest key. */
export async function publishBundle(
  store: Pick<BlobStore, "put">,
  bundle: MapBundle,
): Promise<string> {
  const bytes = await gzip(
    new TextEncoder().encode(canonicalJson(bundle)),
  );
  const sha = await sha256Hex(bytes);
  const path = artifactKey(bundle.mapVersionId, sha, "json.gz");
  await store.put(path, bytes);
  const manifest = parseMapManifest({
    format: "jetlag.map-manifest",
    formatVersion: 1,
    mapVersionId: bundle.mapVersionId,
    pipelineVersion: bundle.pipelineVersion,
    geoAlgoVersion: bundle.geoAlgoVersion,
    sourceSnapshot: {
      osmReplicationAt: "2026-12-01T00:00:00Z",
      feeds: [],
      dem: "golden-plane",
      basemapBuild: "none",
      pipelineVersion: bundle.pipelineVersion,
      geoAlgoVersion: bundle.geoAlgoVersion,
    },
    stats: bundle.stats,
    sizes: { gameDataBytes: bytes.length, basemapBytesByMaxZoom: {} },
    files: [{
      id: "bundle",
      part: "gameData",
      status: "present",
      role: "bundle",
      encoding: "json+gzip",
      path,
      sha256: sha,
      bytes: bytes.length,
    }],
  });
  const manifestBytes = new TextEncoder().encode(canonicalJson(manifest));
  const manifestKey = artifactKey(
    bundle.mapVersionId,
    await sha256Hex(manifestBytes),
    "manifest.json",
  );
  await store.put(manifestKey, manifestBytes);
  return manifestKey;
}

/** The golden map's layer files, streets and DEM, as the layer readers give them. */
export function goldenExtras(golden: GoldenMap): MapExtras {
  return {
    layers: golden.layers,
    streets: golden.streets,
    dem: { elevationM: (lon, lat) => golden.dem.elevationM(lon, lat) },
  };
}

/** The same map under another version id, to fill the cache. */
export function otherVersion(bundle: MapBundle, letter: string): MapBundle {
  return { ...bundle, mapVersionId: `mv_${letter.repeat(64)}` as never };
}

/**
 * A map version the map pipeline built (coastline, water, border, streets and
 * DEM of a made-up place), published as the pipeline does. Returns its id.
 */
export async function publishPipelineMap(
  store: Pick<BlobStore, "put">,
): Promise<string> {
  const manifest = physicalManifest();
  for (const file of manifest.files) {
    // The fixtures hold what the geo engine reads, not the basemap.
    if (file.status !== "present" || file.role === "basemap") continue;
    const name = file.path.split("/").at(-1)!;
    await store.put(file.path, fixture(`physical/${name}`));
  }
  const name =
    "74697301afb95f4eaf2f3bdc00f7d9e481dce891816f82836cfe57d4bf7b5e5a.manifest.json";
  await store.put(
    `maps/pm/${manifest.mapVersionId}/${name}`,
    new TextEncoder().encode(fixtureText(`physical/${name}`)),
  );
  return manifest.mapVersionId;
}
