import { describe, expect, test } from "vitest";
import { artifactKey, sha256Hex } from "./hash.ts";
import { CATEGORY_KEYS } from "./keys.ts";
import { MapManifest } from "./manifest.ts";
import {
  buildPackManifest,
  chunkedFileIds,
  computePackDelta,
  encodePackDelta,
  encodePackManifest,
  PACK_CHUNK_BYTES,
  PackDelta,
  PackManifest,
} from "./pack.ts";

const A = `mv_${"a".repeat(64)}`;
const B = `mv_${"b".repeat(64)}`;

async function file(
  version: string,
  id: string,
  role: string,
  ext: string,
  content: string,
  part: "gameData" | "basemap" = "gameData",
  bytes = content.length,
) {
  const sha256 = await sha256Hex(content);
  return {
    id,
    part,
    role,
    status: "present" as const,
    path: artifactKey(version, sha256, ext),
    sha256,
    bytes,
  };
}

async function manifest(version: string, bundle: string, basemap: string) {
  const files = [
    {
      ...(await file(version, "bundle", "bundle", "json.gz", bundle)),
      encoding: "json+gzip",
    },
    {
      id: "layer:coastline",
      part: "gameData",
      status: "absent",
      role: "layer",
      layer: "coastline",
      reason: "x",
    },
    {
      ...(await file(
        version,
        "basemap",
        "basemap",
        "pmtiles",
        basemap,
        "basemap",
      )),
      maxZoom: 15,
    },
  ];
  return MapManifest.parse({
    format: "jetlag.map-manifest",
    formatVersion: 1,
    mapVersionId: version,
    pipelineVersion: "t",
    geoAlgoVersion: "0",
    sourceSnapshot: {
      osmReplicationAt: "2026-12-22T00:00:00Z",
      feeds: [],
      dem: "none",
      basemapBuild: "20261222",
      pipelineVersion: "t",
      geoAlgoVersion: "0",
    },
    stats: {
      stationCount: 0,
      areaM2: 1,
      featureCounts: Object.fromEntries(CATEGORY_KEYS.map((k) => [k, 0])),
    },
    sizes: {
      gameDataBytes: bundle.length,
      basemapBytesByMaxZoom: { "15": basemap.length },
    },
    files,
  });
}

async function pack(version: string, bundle: string, basemap: string) {
  const m = await manifest(version, bundle, basemap);
  const mf = await file(
    version,
    "manifest",
    "manifest",
    "manifest.json",
    `m${bundle}${basemap}`,
  );
  return buildPackManifest(m, {
    path: mf.path,
    sha256: mf.sha256,
    bytes: mf.bytes,
  });
}

describe("pack manifest", () => {
  test("lists the manifest and every present file, with a size estimate", async () => {
    const p = await pack(A, "bundle-1", "basemap-1");
    expect(p.files.map((f) => f.id)).toEqual(["manifest", "bundle", "basemap"]);
    expect(p.sizes).toEqual({
      gameDataBytes: "mbundle-1basemap-1".length + "bundle-1".length,
      basemapBytes: "basemap-1".length,
      totalBytes: "mbundle-1basemap-1".length + "bundle-1".length +
        "basemap-1".length,
    });
    expect(PackManifest.safeParse(p).success).toBe(true);
  });

  test("is canonical and content-addressed", async () => {
    const first = await encodePackManifest(await pack(A, "x", "y"));
    const second = await encodePackManifest(await pack(A, "x", "y"));
    expect(first.sha256).toBe(second.sha256);
    expect(first.path).toBe(artifactKey(A, first.sha256, "pack.json"));
    expect(first.sha256).toBe(await sha256Hex(first.data));
  });

  test("rejects wrong sizes, wrong paths and wrong chunk counts", async () => {
    const p = await pack(A, "x", "y");
    expect(
      PackManifest.safeParse({ ...p, sizes: { ...p.sizes, totalBytes: 1 } })
        .success,
    ).toBe(false);
    const moved = structuredClone(p);
    moved.files[1]!.path = artifactKey(B, moved.files[1]!.sha256, "json.gz");
    expect(PackManifest.safeParse(moved).success).toBe(false);
    const chunked = structuredClone(p);
    const h = chunked.files[2]!.sha256;
    chunked.files[2]!.chunk = { bytes: 1, sha256: [h, h] };
    expect(PackManifest.safeParse(chunked).success).toBe(false);
  });

  test("large files carry chunk hashes", async () => {
    const m = await manifest(A, "b", "c");
    const basemap = m.files.find((f) => f.id === "basemap")!;
    if (basemap.status !== "present") throw new Error("present");
    basemap.bytes = PACK_CHUNK_BYTES + 1;
    m.sizes.basemapBytesByMaxZoom = { "15": basemap.bytes };
    expect(chunkedFileIds(m)).toEqual(["basemap"]);
    const h1 = await sha256Hex("1");
    const h2 = await sha256Hex("2");
    const mf = {
      path: artifactKey(A, h1, "manifest.json"),
      sha256: h1,
      bytes: 3,
    };
    const p = buildPackManifest(m, mf, { basemap: [h1, h2] });
    expect(p.files.find((f) => f.id === "basemap")!.chunk).toEqual({
      bytes: PACK_CHUNK_BYTES,
      sha256: [h1, h2],
    });
    // Missing hashes are an error, not an unverified file.
    expect(() => buildPackManifest(m, mf)).toThrow();
  });
});

describe("pack delta", () => {
  test("downloads what changed and reuses what has the same hash", async () => {
    const from = await pack(A, "bundle-1", "basemap");
    const to = await pack(B, "bundle-2", "basemap");
    const delta = computePackDelta(from, to);
    expect(delta.download.map((f) => f.id)).toEqual(["manifest", "bundle"]);
    expect(delta.reuse).toEqual([{
      id: "basemap",
      fromId: "basemap",
      path: to.files[2]!.path,
      sha256: to.files[2]!.sha256,
      bytes: "basemap".length,
    }]);
    expect(delta.remove.map((f) => f.id)).toEqual(["manifest", "bundle"]);
    expect(delta.sizes).toEqual({
      downloadBytes: to.sizes.gameDataBytes,
      gameDataDownloadBytes: to.sizes.gameDataBytes,
      basemapDownloadBytes: 0,
      reuseBytes: "basemap".length,
      removeBytes: from.sizes.gameDataBytes,
      fullBytes: to.sizes.totalBytes,
    });
    expect(PackDelta.safeParse(delta).success).toBe(true);
  });

  test("a changed basemap counts as basemap download", async () => {
    const delta = computePackDelta(
      await pack(A, "b", "old-basemap"),
      await pack(B, "b", "new-basemap!"),
    );
    expect(delta.reuse.map((r) => r.id)).toEqual(["bundle"]);
    expect(delta.sizes.basemapDownloadBytes).toBe("new-basemap!".length);
    expect(delta.remove.map((r) => r.id)).toContain("basemap");
  });

  test("the same bytes under another id are reused", async () => {
    const from = await pack(A, "same", "other");
    const to = await pack(B, "other", "same");
    const delta = computePackDelta(from, to);
    expect(delta.reuse.map((r) => [r.id, r.fromId]).sort()).toEqual([
      ["basemap", "bundle"],
      ["bundle", "basemap"],
    ]);
    expect(delta.remove).toEqual([
      expect.objectContaining({ id: "manifest" }),
    ]);
  });

  test("is canonical and stored under the version it leads to", async () => {
    const delta = computePackDelta(
      await pack(A, "1", "x"),
      await pack(B, "2", "x"),
    );
    const encoded = await encodePackDelta(delta);
    expect(encoded.path).toBe(artifactKey(B, encoded.sha256, "delta.json"));
    expect(encoded.sha256).toBe(await sha256Hex(encoded.data));
  });
});
