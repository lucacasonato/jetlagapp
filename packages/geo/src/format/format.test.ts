import { describe, expect, test } from "vitest";
import {
  artifactKey,
  BUNDLE_FORMAT,
  BUNDLE_FORMAT_VERSION,
  canonicalJson,
  CATEGORY_KEYS,
  computeMapVersionId,
  degToE6,
  deltaDecode,
  deltaEncode,
  graphemeCount,
  isLayerKey,
  MANIFEST_FORMAT,
  MANIFEST_FORMAT_VERSION,
  MapBundle,
  MapManifest,
  NEAR_LAYER_KEYS,
  packCoords,
  parseArtifactKey,
  POINT_CATEGORY_KEYS,
  sha256Hex,
  type SourceSnapshot,
  unpackCoords,
  validateLayerProperties,
} from "./index.ts";

const snapshot: SourceSnapshot = {
  osmReplicationAt: "2026-12-01T00:00:00Z",
  feeds: [],
  dem: "test",
  basemapBuild: "20261201",
  pipelineVersion: "test-1",
  geoAlgoVersion: "0",
};

async function tinyBundle() {
  const id = await computeMapVersionId({
    inputs: { n: 1 },
    sourceSnapshot: snapshot,
  });
  const strings = ["", "Europe/Zurich", "Alpha", "Béta", "S1"];
  const ring = packCoords([[8_000_000, 47_000_000], [8_010_000, 47_000_000], [
    8_005_000,
    47_010_000,
  ]]);
  const featureCounts = Object.fromEntries(CATEGORY_KEYS.map((k) => [k, 0]));
  return {
    format: BUNDLE_FORMAT,
    formatVersion: BUNDLE_FORMAT_VERSION,
    mapVersionId: id,
    pipelineVersion: "test-1",
    geoAlgoVersion: "0",
    primaryTimeZone: "Europe/Zurich",
    bbox: [8_000_000, 47_000_000, 8_010_000, 47_010_000],
    strings,
    border: { polygons: [{ rings: [ring] }], areaM2: 1000 },
    exclusions: [],
    divisions: [1, 2, 3, 4].map((level) => ({
      level,
      applicable: false,
      name: -1,
      coveragePct: 0,
    })),
    stations: {
      id: ["a", "b"],
      name: [2, 3],
      nameLength: [5, 4],
      lonE6: deltaEncode([8_002_000, 8_004_000]),
      latE6: deltaEncode([47_002_000, 47_003_000]),
      tz: [1, 1],
      parent: [-1, -1],
      modes: [1, 1],
    },
    lines: { id: ["l1"], name: [4], color: [0xff0000], mode: [0] },
    patterns: {
      line: [0],
      headsign: [3],
      station: [[0, 1]],
      stops: ["11"],
      shape: [packCoords([[8_002_000, 47_002_000], [8_004_000, 47_003_000]])],
      source: ["osm"],
      tripCount: [null],
      weekdayMask: [null],
      serviceStart: [null],
      serviceEnd: [null],
    },
    categories: CATEGORY_KEYS.map((key) => ({
      key,
      enabled: true,
      definitionKey: `map.category.${key}.definition`,
      options: {},
      ...((POINT_CATEGORY_KEYS as readonly string[]).includes(key)
        ? {
          features: {
            id: [],
            name: [],
            lonE6: [],
            latE6: [],
            openingHours: [],
            tz: [],
            provenance: [],
          },
        }
        : {}),
    })),
    featureIndex: {
      nearest: { coastline: { dCm: [100, 200], feature: [2, 2] } },
      near: Object.fromEntries(
        NEAR_LAYER_KEYS.map((
          k,
        ) => [k, { start: [0, 1, 1], feature: [2], dCm: [-500] }]),
      ),
      elev: {
        radiiM: [500],
        centerDm: [10, 20],
        minAbsDm: [[5, 5]],
        maxAbsDm: [[30, 30]],
      },
    },
    questionAvailability: { "radar.r1": { state: "available" } },
    validation: [],
    deckRecommendations: [],
    rules: {
      intro: "",
      versionNumber: 1,
      publishedAt: "2026-12-22T12:00:00Z",
      changelog: "x",
      featuresInExclusionsCount: true,
      anchorMode: "station",
    },
    attribution: [{
      id: "osm",
      kind: "osm",
      text: "© OpenStreetMap contributors",
    }],
    stats: { stationCount: 2, areaM2: 1000, featureCounts },
  };
}

describe("canonical JSON and ids", () => {
  test("sorts keys and rejects unsupported values", () => {
    expect(canonicalJson({ b: 1, a: [true, null, "x"] })).toBe(
      '{"a":[true,null,"x"],"b":1}',
    );
    expect(() => canonicalJson({ a: undefined })).toThrow();
    expect(() => canonicalJson({ a: NaN })).toThrow();
  });

  test("sha256", async () => {
    expect(await sha256Hex("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });

  test("version id depends on inputs and snapshot, not key order", async () => {
    const a = await computeMapVersionId({
      inputs: { x: 1, y: 2 },
      sourceSnapshot: snapshot,
    });
    const b = await computeMapVersionId({
      inputs: { y: 2, x: 1 },
      sourceSnapshot: snapshot,
    });
    const c = await computeMapVersionId({
      inputs: { x: 1, y: 3 },
      sourceSnapshot: snapshot,
    });
    const d = await computeMapVersionId({
      inputs: { x: 1, y: 2 },
      sourceSnapshot: { ...snapshot, pipelineVersion: "test-2" },
    });
    expect(a).toBe(b);
    expect(new Set([a, c, d]).size).toBe(3);
    expect(a).toMatch(/^mv_[0-9a-f]{64}$/);
  });

  test("artifact keys round-trip", async () => {
    const id = await computeMapVersionId({
      inputs: null,
      sourceSnapshot: snapshot,
    });
    const sha = await sha256Hex("file");
    const key = artifactKey(id, sha, "json.gz");
    expect(parseArtifactKey(key)).toEqual({
      mapVersionId: id,
      sha256: sha,
      ext: "json.gz",
    });
    expect(parseArtifactKey("maps/pm/x/y.z")).toBeNull();
  });
});

describe("coordinates", () => {
  test("pack and delta round-trip", () => {
    const pts = [[8_000_001, 47_000_002], [7_999_000, 47_000_100], [
      8_001_000,
      46_999_000,
    ]] as const;
    expect(unpackCoords(packCoords(pts))).toEqual(pts);
    expect(deltaDecode(deltaEncode([5, 3, 9, 9]))).toEqual([5, 3, 9, 9]);
    expect(degToE6(8.123456789)).toBe(8_123_457);
  });
});

describe("map bundle schema", () => {
  test("accepts a minimal valid bundle", async () => {
    expect(MapBundle.safeParse(await tinyBundle()).success).toBe(true);
  });

  test("counts graphemes, not code units", () => {
    expect(graphemeCount("Béta")).toBe(4);
    expect(graphemeCount("東京駅")).toBe(3);
  });

  test.each<[string, (b: Awaited<ReturnType<typeof tinyBundle>>) => void]>([
    ["wrong nameLength", (b) => (b.stations.nameLength[1] = 5)],
    ["ragged column", (b) => b.stations.tz.pop()],
    ["string index out of range", (b) => (b.stations.name[0] = 99)],
    ["pattern station out of range", (b) => (b.patterns.station[0] = [0, 7])],
    ["stops length differs", (b) => (b.patterns.stops[0] = "1")],
    [
      "bad CSR offsets",
      (b) => (b.featureIndex.near["landmass"]!.start = [0, 2, 1]),
    ],
    ["missing category", (b) => b.categories.pop()],
    [
      "point category without features",
      (b) => delete (b.categories[0] as { features?: unknown }).features,
    ],
    ["odd packed coordinates", (b) => b.patterns.shape[0]!.push(1)],
    ["bad instant", (b) => (b.rules.publishedAt = "2026-12-22 12:00")],
    ["unknown metro line", (b) => {
      (b.featureIndex.nearest as Record<string, unknown>)["metro_line:nope"] = {
        dCm: [1, 1],
        feature: [2, 2],
      };
    }],
    [
      "nearest half empty",
      (b) => (b.featureIndex.nearest["coastline"]!.dCm[0] = -1),
    ],
    ["non-integer coordinate", (b) => (b.stations.lonE6[0] = 1.5)],
    [
      "unknown field value",
      (b) => ((b as { format: string }).format = "other"),
    ],
  ])("rejects: %s", async (_name, mutate) => {
    const b = await tinyBundle();
    mutate(b);
    expect(MapBundle.safeParse(b).success).toBe(false);
  });
});

describe("manifest schema", () => {
  async function manifest() {
    const id = await computeMapVersionId({
      inputs: null,
      sourceSnapshot: snapshot,
    });
    const sha = await sha256Hex("bundle");
    return {
      format: MANIFEST_FORMAT,
      formatVersion: MANIFEST_FORMAT_VERSION,
      mapVersionId: id,
      pipelineVersion: "test-1",
      geoAlgoVersion: "0",
      sourceSnapshot: snapshot,
      stats: (await tinyBundle()).stats,
      sizes: { gameDataBytes: 6, basemapBytesByMaxZoom: {} },
      files: [
        {
          id: "bundle",
          part: "gameData",
          status: "present",
          role: "bundle",
          encoding: "json+gzip",
          path: artifactKey(id, sha, "json.gz"),
          sha256: sha,
          bytes: 6,
        },
        {
          id: "layer:coastline",
          part: "gameData",
          status: "absent",
          role: "layer",
          layer: "coastline",
          reason: "x",
        },
      ],
    };
  }

  test("accepts a valid manifest", async () => {
    expect(MapManifest.safeParse(await manifest()).success).toBe(true);
  });

  test("rejects a path that does not match the hash", async () => {
    const m = await manifest();
    (m.files[0] as { sha256: string }).sha256 = await sha256Hex("other");
    expect(MapManifest.safeParse(m).success).toBe(false);
  });

  test("rejects a wrong game data size and duplicate ids", async () => {
    const m = await manifest();
    m.sizes.gameDataBytes = 7;
    expect(MapManifest.safeParse(m).success).toBe(false);
    const d = await manifest();
    (d.files[1] as { id: string }).id = "bundle";
    expect(MapManifest.safeParse(d).success).toBe(false);
  });

  test("a layer entry needs a layer key", async () => {
    const m = await manifest();
    delete (m.files[1] as { layer?: string }).layer;
    expect(MapManifest.safeParse(m).success).toBe(false);
  });
});

describe("layer files", () => {
  test("layer keys", () => {
    expect(isLayerKey("coastline")).toBe(true);
    expect(isLayerKey("metro_line:ln_1")).toBe(true);
    expect(isLayerKey("metro_line:")).toBe(false);
    expect(isLayerKey("street")).toBe(false);
  });

  test("feature properties", () => {
    expect(
      validateLayerProperties("admin_division_2", {
        id: "d2_0_0",
        name: "X",
        level: 2,
      }).success,
    ).toBe(true);
    expect(
      validateLayerProperties("admin_division_2", { id: "d2_0_0" }).success,
    ).toBe(false);
    expect(
      validateLayerProperties("metro_line", { id: "f", lineId: "ln_1" })
        .success,
    ).toBe(true);
  });
});
