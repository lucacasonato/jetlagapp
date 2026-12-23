import { readFileSync, writeFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import type { LayerFeature, LonLatTuple } from "../answer/types.ts";
import { computeAnswer } from "../answer/index.ts";
import { createEliminationHost } from "../elimination/index.ts";
import { buildGoldenMap } from "../../test/golden/map.ts";
import { validateLayerProperties } from "../format/index.ts";
import { readBundle } from "../reader.ts";
import {
  computeFilesSnapshot,
  DEM_POINTS,
  fixture,
  fixtureText,
  physicalManifest,
  physicalSource,
} from "../test-support/files.ts";
import {
  createDem,
  createDemFromSpec,
  DemError,
  FgbError,
  FlatGeobuf,
  MapFileError,
  PmtilesArchive,
  readLayerFile,
  readMapExtras,
  readStreetFile,
} from "./index.ts";

const SNAPSHOT = new URL("../test-support/files.json", import.meta.url);

// What the pipeline wrote (physical fixture map), by file.
const COAST =
  "3e56f1b0250a9e5b5498c378f11cbe6c3f157e56802dba79e47e17ebe5bca526";
const BORDER =
  "7b7fa163a3cc770bc46714c5606129982aea4fc9fcde850c4edbc26fec489669";
const WATER =
  "8b01e3dad2f9901994b20701a3d4d4ec217b968f14572bdeef8233973bbf0894";
const STREETS =
  "0066bfdc40a0e80c262b47d44b76cbbc05b630f375189cd8053aedc4efe73b5e";
const DEM = "d88d6ea70a33620faf4e14feb98420d777aa2c8fee97d561635c1ecae8faba89";

type Seq = {
  properties: Record<string, unknown>;
  geometry: { type: string; coordinates: unknown };
};

/** Features as GDAL (`ogr2ogr -f GeoJSONSeq`) reads the same file, or wrote the source. */
function oracle(path: string): Seq[] {
  return fixtureText(path).trim().split("\n").map((l) => JSON.parse(l) as Seq);
}

const area = (ring: LonLatTuple[]) => {
  let sum = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    sum += ring[j]![0] * ring[i]![1] - ring[i]![0] * ring[j]![1];
  }
  return sum;
};

/** Rings wound as GeoJSON: exterior counter-clockwise, holes clockwise. */
function wind(coordinates: LonLatTuple[][][]): LonLatTuple[][][] {
  return coordinates.map((polygon) =>
    polygon.map((ring, i) => {
      const ccw = area(ring) > 0;
      return ccw === (i === 0) ? ring : [...ring].reverse();
    })
  );
}

/** Files with a spatial index are written in Hilbert order, not source order. */
function expectSameFeatures(
  actual: LayerFeature[],
  expected: Seq[],
  options: { sort?: boolean } = {},
) {
  if (options.sort === true) {
    const byId = (a: { id: string }, b: { id: string }) => a.id < b.id ? -1 : 1;
    actual = [...actual].sort(byId);
    expected = [...expected].sort((a, b) =>
      byId(
        { id: a.properties["id"] as string },
        { id: b.properties["id"] as string },
      )
    );
  }
  expect(actual.map((f) => f.id)).toEqual(
    expected.map((e) => e.properties["id"]),
  );
  actual.forEach((f, i) => {
    const e = expected[i]!;
    expect(f.name).toBe((e.properties["name"] as string | null) ?? undefined);
    expect(f.level).toBe(e.properties["level"] as number | undefined);
    expect(f.geometry.type).toBe(e.geometry.type);
    const want = f.geometry.type === "MultiPolygon"
      ? wind(e.geometry.coordinates as LonLatTuple[][][])
      : e.geometry.coordinates;
    expect(f.geometry.coordinates).toEqual(want);
  });
}

describe("layer files written by the pipeline", () => {
  test.each(
    [
      ["coastline", COAST],
      ["international_border", BORDER],
      ["body_of_water", WATER],
    ] as const,
  )("%s matches GDAL's reading of the file", (layer, sha) => {
    const features = readLayerFile(fixture(`physical/${sha}.fgb`), layer);
    expect(features.length).toBeGreaterThan(0);
    expectSameFeatures(features, oracle(`expected/${sha}.geojsonseq`));
  });

  test("the lake keeps its name and the sea has none", () => {
    const water = readLayerFile(
      fixture(`physical/${WATER}.fgb`),
      "body_of_water",
    );
    expect(water.find((f) => f.id === "a402")?.name).toBe("Fixture Lake");
    expect(water.some((f) => f.name === undefined)).toBe(true);
  });

  test("polygon rings are closed and wound as GeoJSON", () => {
    const water = readLayerFile(
      fixture(`physical/${WATER}.fgb`),
      "body_of_water",
    );
    for (const f of water) {
      if (f.geometry.type !== "MultiPolygon") throw new Error("not a polygon");
      for (const polygon of f.geometry.coordinates) {
        polygon.forEach((ring, i) => {
          expect(ring[0]).toEqual(ring[ring.length - 1]);
          expect(area([...ring]) > 0).toBe(i === 0);
        });
      }
    }
  });

  test("the street file gives one way per street", () => {
    const ways = readStreetFile(fixture(`physical/${STREETS}.fgb`));
    expect(ways.map((w) => [w.id, w.name])).toEqual([
      ["s404", "Fixture Path"],
      ["s403", "Fixture Street"],
      ["s401", "Fixture Street"],
    ]);
    const want = oracle(`expected/${STREETS}.geojsonseq`);
    ways.forEach((w, i) => {
      expect([w.line]).toEqual(want[i]!.geometry.coordinates);
    });
  });

  test("a street of several lines gets one way per line", () => {
    const ways = readStreetFile(fixture("divisions/admin_border_1.fgb"));
    const ids = ways.map((w) => w.id);
    expect(ids).toContain("b00");
    expect(ids).toContain("b00~1");
    expect(ids.indexOf("b00~1")).toBe(ids.indexOf("b00") + 1);
    expect(new Set(ways.map((w) => w.id)).size).toBe(ways.length);
  });
});

// Eight lines of central Hamburg (U1 to U4 and the S-Bahn lines, which OSM tags
// as light rail), as the pipeline wrote them for the metro line layer: one
// feature per line, its id the line id, geometry clipped to the border.
describe("metro line layer written by the pipeline", () => {
  const bytes = () => fixture("metro/metro_line.fgb");

  test("matches GDAL's reading of the file", () => {
    const features = readLayerFile(bytes(), "metro_line");
    expect(features.length).toBe(8);
    expectSameFeatures(features, oracle("metro/metro_line.geojsonseq"), {
      sort: true,
    });
    expect(features.map((f) => f.name).toSorted()).toEqual(
      ["S1", "S2", "S3", "S5", "U1", "U2", "U3", "U4"],
    );
    for (const f of features) {
      expect(f.geometry.type).toBe("MultiLineString");
      expect(f.geometry.coordinates.length).toBeGreaterThan(0);
    }
  });

  test("the file meets the layer spec: id equals lineId, ids are unique", () => {
    const file = FlatGeobuf.open(bytes());
    const ids = new Set<string>();
    for (const f of file.features()) {
      const parsed = validateLayerProperties("metro_line", f.properties);
      expect(parsed.success).toBe(true);
      expect(f.properties["lineId"]).toBe(f.properties["id"]);
      ids.add(f.properties["id"] as string);
    }
    expect(ids.size).toBe(8);
  });

  test("a bbox read returns the lines that reach it", () => {
    const all = readLayerFile(bytes(), "metro_line");
    // A small box around the Hauptbahnhof: some lines, not all of the file's lines are guaranteed.
    const near = readLayerFile(bytes(), "metro_line", {
      bbox: [10.005, 53.55, 10.01, 53.555],
    });
    expect(near.length).toBeGreaterThan(0);
    expect(near.length).toBeLessThanOrEqual(all.length);
    expect(near.every((f) => all.some((a) => a.id === f.id))).toBe(true);
    expect(
      readLayerFile(bytes(), "metro_line", { bbox: [0, 0, 1, 1] }),
    ).toEqual([]);
  });
});

describe("division layers", () => {
  test("levels, names, holes and parts survive, and any winding is normalised", () => {
    const features = readLayerFile(
      fixture("divisions/admin_division_2.fgb"),
      "admin_division_2",
    );
    expect(features.length).toBe(36);
    expectSameFeatures(
      features,
      oracle("divisions/admin_division_2.geojsonseq"),
      {
        sort: true,
      },
    );
    expect(features.every((f) => f.level === 2)).toBe(true);
    const odd = features.find((f) => f.id === "d2-23")!;
    if (odd.geometry.type !== "MultiPolygon") throw new Error("not a polygon");
    expect(odd.geometry.coordinates.length).toBe(2);
    expect(odd.geometry.coordinates[0]!.length).toBe(2);
  });

  test("line layers keep unnamed features without a name", () => {
    const features = readLayerFile(
      fixture("divisions/admin_border_1.fgb"),
      "admin_border_1",
    );
    expect(features.length).toBe(40);
    expect(features.find((f) => f.id === "b01")!.name).toBeUndefined();
    expect(features.find((f) => f.id === "b00")!.name).toBe("Border 0");
    expectSameFeatures(
      features,
      oracle("divisions/admin_border_1.geojsonseq"),
      {
        sort: true,
      },
    );
  });
});

describe("bbox reads", () => {
  const bytes = fixture("divisions/admin_division_2.fgb");
  const all = readLayerFile(bytes, "admin_division_2");
  const bboxOf = (f: LayerFeature): [number, number, number, number] => {
    const pts = (f.geometry.coordinates as LonLatTuple[][][]).flat(2);
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  };
  const meets = (
    a: readonly number[],
    b: readonly number[],
  ) => a[0]! <= b[2]! && a[2]! >= b[0]! && a[1]! <= b[3]! && a[3]! >= b[1]!;

  test("the R-tree has several levels", () => {
    const file = FlatGeobuf.open(bytes);
    expect(file.header.indexNodeSize).toBe(16);
    expect(file.header.featuresCount).toBe(36);
  });

  test.each(
    [
      [[7.4, 43.7, 7.42, 43.715]],
      [[7.4349, 43.7349, 7.4351, 43.7351]],
      [[7.445, 43.72, 7.47, 43.75]],
      [[7.3, 43.6, 7.6, 43.9]],
      [[8, 44, 9, 45]],
    ] as const,
  )("%j gives the features that meet it, in file order", (bbox) => {
    const got = readLayerFile(bytes, "admin_division_2", { bbox });
    const want = all.filter((f) => meets(bboxOf(f), bbox));
    expect(got.map((f) => f.id)).toEqual(want.map((f) => f.id));
    expect(got).toEqual(want);
  });

  test("a small box reads few features, and a box over everything reads all", () => {
    expect(
      readLayerFile(bytes, "admin_division_2", {
        bbox: [7.4, 43.7, 7.42, 43.715],
      })
        .length,
    ).toBeLessThan(10);
    expect(
      readLayerFile(bytes, "admin_division_2", { bbox: [7, 43, 8, 44] }).length,
    ).toBe(36);
  });

  test("a file without an index is filtered feature by feature", () => {
    const plain = fixture("divisions/admin_border_1.noindex.fgb");
    expect(FlatGeobuf.open(plain).header.indexNodeSize).toBe(0);
    const bbox = [7.4, 43.7, 7.5, 43.75] as const;
    const withIndex = readLayerFile(
      fixture("divisions/admin_border_1.fgb"),
      "admin_border_1",
      { bbox },
    );
    const without = readLayerFile(plain, "admin_border_1", { bbox });
    expect(without.length).toBeGreaterThan(0);
    expect(without.length).toBeLessThan(40);
    const byId = (a: LayerFeature, b: LayerFeature) => a.id < b.id ? -1 : 1;
    expect([...without].sort(byId)).toEqual([...withIndex].sort(byId));
  });
});

describe("bad files", () => {
  test("not a FlatGeobuf file", () => {
    expect(() => FlatGeobuf.open(new Uint8Array(40))).toThrow(FgbError);
    expect(() => FlatGeobuf.open(new Uint8Array(3))).toThrow(FgbError);
  });

  test("the geometry type must match the layer", () => {
    expect(() =>
      readLayerFile(fixture(`physical/${STREETS}.fgb`), "body_of_water")
    ).toThrow(FgbError);
  });

  test("truncated files", () => {
    const bytes = fixture(`physical/${WATER}.fgb`);
    expect(() => readLayerFile(bytes.slice(0, 100), "body_of_water")).toThrow(
      FgbError,
    );
    expect(() =>
      readLayerFile(bytes.slice(0, bytes.length - 20), "body_of_water")
    )
      .toThrow(FgbError);
  });
});

describe("DEM", () => {
  const dem = createDem(fixture(`physical/${DEM}.pmtiles`));

  test("matches the pipeline's reference reader exactly", () => {
    const reference = JSON.parse(
      fixtureText("expected/dem-reference.json"),
    ) as [number, number, number][];
    expect(reference.length).toBe(289);
    for (const [lon, lat, metres] of reference) {
      expect(dem.elevationM(lon, lat)).toBe(metres);
    }
  });

  test("sea level at sea, a slope inland", () => {
    expect(dem.elevationM(7.45, 43.714)).toBe(0);
    const inland = dem.elevationM(7.45, 43.777);
    expect(inland).toBeGreaterThan(200);
    expect(inland).toBeLessThan(300);
  });

  test("the same answer after the tile cache turned over", () => {
    const small = createDem(fixture(`physical/${DEM}.pmtiles`), {
      cacheTiles: 1,
    });
    const first = DEM_POINTS.map(([lon, lat]) => dem.elevationM(lon, lat));
    // One tile at a time: every other read decodes a tile again.
    for (let round = 0; round < 3; round++) {
      expect(DEM_POINTS.map(([lon, lat]) => small.elevationM(lon, lat)))
        .toEqual(first);
    }
  });

  test("a position without tiles is an error, not a number", () => {
    expect(() => dem.elevationM(100, 10)).toThrow(DemError);
    expect(() => dem.elevationM(7.45, 89)).toThrow(DemError);
  });

  test("the archive covers zooms 8 to 13", () => {
    const archive = new PmtilesArchive(fixture(`physical/${DEM}.pmtiles`));
    expect([archive.minZoom, archive.maxZoom, archive.tileType]).toEqual([
      8,
      13,
      2,
    ]);
  });

  test("not a DEM", () => {
    expect(() => createDem(new Uint8Array(200))).toThrow();
    expect(() => createDem(fixture(`physical/${WATER}.fgb`))).toThrow();
  });
});

describe("elimination worker", () => {
  test("builds the DEM from the bytes of the DEM file", async () => {
    const golden = await buildGoldenMap();
    const host = createEliminationHost({ createDem: createDemFromSpec });
    const load = (dem: unknown) =>
      host.handle({
        id: 1,
        type: "load",
        map: { bundle: golden.bundle, layers: golden.layers, dem },
      });
    expect(await load(fixture(`physical/${DEM}.pmtiles`))).toMatchObject({
      ok: true,
    });
    expect(await load("golden-plane")).toMatchObject({ ok: false });
  });
});

describe("map extras from the manifest", () => {
  const manifest = physicalManifest();

  test("reads every present file and leaves the others out", async () => {
    const extras = await readMapExtras(manifest, physicalSource);
    expect(Object.keys(extras.layers).sort()).toEqual([
      "body_of_water",
      "coastline",
      "international_border",
    ]);
    expect(extras.streets?.length).toBe(3);
    expect(extras.dem?.elevationM(7.45, 43.714)).toBe(0);
  });

  test("a missing file", async () => {
    const error = await readMapExtras(
      manifest,
      (path) =>
        path.endsWith(".pmtiles")
          ? Promise.resolve(null)
          : physicalSource(path),
    ).catch((e) => e);
    expect(error).toBeInstanceOf(MapFileError);
    expect(error).toMatchObject({ code: "missing", fileId: "dem" });
  });

  test("a file that does not match its hash", async () => {
    const error = await readMapExtras(manifest, async (path) => {
      const bytes = await physicalSource(path);
      return bytes !== null && path.endsWith(".fgb")
        ? bytes.map((b, i) => i === 60 ? b ^ 1 : b)
        : bytes;
    }).catch((e) => e);
    expect(error).toMatchObject({ code: "hash_mismatch" });
  });
});

describe("answers from the pipeline's files", () => {
  test("the engine answers from layers, streets and DEM", async () => {
    const manifest = physicalManifest();
    const bundleEntry = manifest.files.find((f) => f.role === "bundle")!;
    if (bundleEntry.status !== "present") throw new Error("no bundle");
    const bundle = await readBundle((await physicalSource(bundleEntry.path))!, {
      manifest,
    });
    const extras = await readMapExtras(manifest, physicalSource);
    const map = { bundle, ...extras, dem: extras.dem! };
    const now = Temporal.Instant.from("2026-12-22T18:11:03Z");
    const at = (lon: number, lat: number) => ({
      lon,
      lat,
      accuracyM: 5,
      fixAt: now.subtract({ seconds: 5 }),
    });
    const ask = (
      question: string,
      a: ReturnType<typeof at>,
      h: ReturnType<typeof at>,
    ) =>
      computeAnswer(map, {
        question,
        units: "metric",
        now,
        hider: h,
        anchor: a,
      } as never);

    // Inland (about 250 m) against the shore (sea level): the seekers are lower.
    const sea = ask("measuring.sea_level", at(7.45, 43.714), at(7.45, 43.777));
    expect(sea).toMatchObject({ status: "answer", answer: "further" });
    expect(sea.status === "answer" && sea.explanation).toMatchObject({
      kind: "measuring_elevation",
      seekerDm: 0,
    });

    const coast = ask("measuring.coastline", at(7.45, 43.74), at(7.45, 43.78));
    expect(coast).toMatchObject({ status: "answer", answer: "further" });

    const street = ask(
      "matching.street_or_path",
      at(7.43, 43.7815),
      at(7.44, 43.7815),
    );
    expect(street).toMatchObject({ status: "answer", answer: "yes" });
  });
});

describe("snapshot", () => {
  test("matches files.json", async () => {
    const actual = JSON.parse(JSON.stringify(await computeFilesSnapshot()));
    if (process.env["UPDATE_GOLDEN"] === "1") {
      writeFileSync(SNAPSHOT, JSON.stringify(actual, null, 1) + "\n");
    }
    expect(actual).toEqual(JSON.parse(readFileSync(SNAPSHOT, "utf8")));
  });
});
