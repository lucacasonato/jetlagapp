// Fakes for tests: tools that write small files, and a fetch that serves a map of URLs.
import {
  type BBoxDeg,
  type BuildInputs,
  makeBuildRequest,
  TransitInputs,
} from "@jetlag/maps-protocol";
import type { BuildDeps } from "./build.ts";
import { silentLogger } from "./log.ts";
import { MemoryStore } from "./store.ts";
import type { ClipTarget, FeatureTools } from "./features/tools.ts";
import {
  type DuckdbRun,
  type ElevationRequest,
  type ExportOptions,
  type LayerRow,
  ToolError,
  type Tools,
} from "./tools.ts";

/** Feature tools over canned GeoJSON sequences: `poi` and `admin` are what `exportOsm` "exports". */
export class FakeFeatureTools implements FeatureTools {
  poi = "";
  admin = "";
  readonly calls: string[] = [];

  async exportOsm(
    _source: string,
    scratchDir: string,
    name: string,
  ): Promise<string> {
    this.calls.push(`exportOsm:${name}`);
    const path = `${scratchDir}/${name}.geojsonseq`;
    await Deno.writeTextFile(path, name === "admin" ? this.admin : this.poi);
    return path;
  }

  /** What each `clip` call was asked to cut to: a box, or the drawn area as WKT. */
  readonly targets: ClipTarget[] = [];

  /** The canned data is already inside the border: copy it. */
  async clip(
    input: string,
    output: string,
    target: ClipTarget,
  ): Promise<void> {
    this.calls.push("clip");
    this.targets.push(target);
    await Deno.copyFile(input, output);
  }

  async toFlatGeobuf(
    input: string,
    output: string,
    layer: string,
  ): Promise<void> {
    this.calls.push(`toFlatGeobuf:${layer}`);
    await Deno.writeTextFile(
      output,
      `fgb:${layer}\n${await Deno.readTextFile(input)}`,
    );
  }
}

export const TEST_INPUTS: BuildInputs = {
  region: "europe/testland",
  extractDate: "2026-12-22",
  border: { bbox: [7.4, 43.7, 7.5, 43.8] },
  primaryTimeZone: "Europe/Monaco",
  basemapBuild: "20261222",
  basemapMaxZoom: 15,
  transit: TransitInputs.parse({}),
};

/** The transit objects of `fixtures/fixture.osm`, as `osmium cat -f opl` writes them. */
export const FIXTURE_OPL = new URL(
  "../fixtures/transit/fixture.opl",
  import.meta.url,
);
/** A small GTFS feed that goes with the OSM fixture. */
export const MINI_GTFS = new URL(
  "../fixtures/transit/mini-gtfs.zip",
  import.meta.url,
);
export const TEST_FEED_URL = "https://feeds.test/mini-gtfs.zip";
export const TEST_FEED = {
  catalog: "manual" as const,
  feedId: "fixture/mini",
  url: TEST_FEED_URL,
  excludeRoutes: [],
};

export const TEST_EXTRACT_URL =
  "https://geofabrik.test/europe/testland/testland-261222.osm.pbf";
export const TEST_LAND_URL =
  "https://osmdata.test/land-polygons-split-4326.zip";
/** The elevation tile that covers `TEST_INPUTS`. */
export const TEST_DEM_URL =
  "https://dem.test/Copernicus_DSM_COG_10_N43_00_E007_00_DEM/Copernicus_DSM_COG_10_N43_00_E007_00_DEM.tif";

const sample = (name: string) =>
  Deno.readFileSync(new URL(`../fixtures/${name}`, import.meta.url));

/** The elevation the fake serves at a Web Mercator position (metres). */
export const fakeElevationM = (x: number, y: number) =>
  500 + 400 * Math.sin(x / 5_000) + 100 * Math.cos(y / 7_000);

export class FakeTools implements Tools {
  readonly calls: string[] = [];
  /** The DuckDB scripts that ran, in order. */
  readonly scripts: string[] = [];
  /** Features in every OSM export. */
  exportedFeatures = 2;
  /** Rows of the review queries (`coast_review`, `water_review`). */
  coastReviewRows: unknown[] = [];
  waterReviewRows: unknown[] = [];
  /** Land share (0 to 1) the divisions of a game level cover; default 1. */
  landCoverage: Record<number, number> = {};
  /** What `readLayer` returns for a file, by file name; others read as empty. */
  layerRows: Record<string, LayerRow[]> = {};
  /** The transit objects `exportTransit` writes (OPL text); the fixture's by default. */
  transitOpl: string | undefined;
  /** Rows in every layer table. */
  layerFeatures = 2;
  failOn: keyof Tools | undefined;
  timestamp = Temporal.Instant.from("2026-12-22T21:21:12Z");
  readonly features = new FakeFeatureTools();

  #enter(name: keyof Tools): void {
    this.calls.push(name);
    if (this.failOn === name) {
      throw new ToolError("osmium", 2, "stderr line that stays in the logs");
    }
  }

  replicationTimestamp(): Promise<Temporal.Instant> {
    this.#enter("replicationTimestamp");
    return Promise.resolve(this.timestamp);
  }

  async clip(_input: string, output: string): Promise<void> {
    this.#enter("clip");
    await Deno.writeTextFile(output, "clipped");
  }

  async exportTransit(_pbf: string, scratchDir: string): Promise<string> {
    this.#enter("exportTransit");
    const path = `${scratchDir}/transit.opl`;
    if (this.transitOpl === undefined) await Deno.copyFile(FIXTURE_OPL, path);
    else await Deno.writeTextFile(path, this.transitOpl);
    return path;
  }

  /** The box of the last basemap extract. */
  basemapBbox: BBoxDeg | undefined;

  /** The source of the last basemap extract. */
  basemapSource: string | undefined;

  async basemapExtract(
    source: string,
    output: string,
    bbox: BBoxDeg,
  ): Promise<void> {
    this.#enter("basemapExtract");
    this.basemapSource = source;
    this.basemapBbox = bbox;
    await Deno.writeTextFile(output, "basemap bytes");
  }

  versions(): Promise<Record<string, string>> {
    return Promise.resolve({});
  }

  /** What each `extract` call was asked for, in order. */
  extracts: {
    bbox: BBoxDeg;
    strategy: string;
    relationTypes?: readonly string[];
  }[] = [];

  async extract(
    _input: string,
    output: string,
    bbox: BBoxDeg,
    strategy: string,
    relationTypes?: readonly string[],
  ): Promise<void> {
    this.#enter("extract");
    this.extracts.push({
      bbox,
      strategy,
      ...(relationTypes === undefined ? {} : { relationTypes }),
    });
    await Deno.writeTextFile(output, "extract");
  }

  async osmExport(
    _input: string,
    output: string,
    _options: ExportOptions,
  ): Promise<number> {
    this.#enter("osmExport");
    await Deno.writeTextFile(output, "{}\n".repeat(this.exportedFeatures));
    return this.exportedFeatures;
  }

  async cutLand(_source: string, output: string): Promise<void> {
    this.#enter("cutLand");
    await Deno.writeTextFile(output, "land");
  }

  async duckdb(run: DuckdbRun): Promise<string> {
    this.#enter("duckdb");
    this.scripts.push(run.script);
    // DuckDB creates the database file, as the real tool does.
    await Deno.writeFile(run.database, new Uint8Array(), { append: true });
    const target = /TO '([^']+\.fgb)'/.exec(run.script);
    if (target) {
      const base = sample(
        run.script.includes("GEOMETRY_TYPE 'MULTIPOLYGON'")
          ? "sample-polygons.fgb"
          : "sample-lines.fgb",
      );
      // Bytes after the features are ignored; they make every layer file distinct.
      const tail = new TextEncoder().encode(target[1]!.split("/").at(-1));
      const bytes = new Uint8Array(base.length + tail.length);
      bytes.set(base);
      bytes.set(tail, base.length);
      await Deno.writeFile(target[1]!, bytes);
    }
    if (!run.json) return "";
    if (run.script.includes("FROM coast_review")) {
      return JSON.stringify(this.coastReviewRows);
    }
    if (run.script.includes("admin_cover_")) {
      const levels = [...run.script.matchAll(/SELECT (\d) AS level/g)];
      return JSON.stringify(levels.map((m) => ({
        level: Number(m[1]),
        covered: 1000 * (this.landCoverage[Number(m[1])] ?? 1),
        total: 1000,
      })));
    }
    if (run.script.includes("FROM water_review")) {
      return JSON.stringify(this.waterReviewRows);
    }
    return `[{"n": ${this.layerFeatures}}]`;
  }

  async readLayer(path: string): Promise<LayerRow[]> {
    this.#enter("readLayer");
    const name = path.split("/").at(-1)!;
    const canned = this.layerRows[name];
    if (canned !== undefined) return canned;
    // A file the feature tools "wrote": its features, as the sequence holds them.
    if (name === "layer-metro_line.fgb") {
      const [, ...lines] = (await Deno.readTextFile(path)).split("\n");
      return lines.filter((l) => l !== "").map((l) => {
        const f = JSON.parse(l) as {
          geometry: LayerRow["geometry"];
          properties: { id: string; name?: string };
        };
        return { ...f.properties, geometry: f.geometry };
      });
    }
    return [];
  }

  elevation(request: ElevationRequest): Promise<Float32Array> {
    this.#enter("elevation");
    const [minX, minY, maxX, maxY] = request.extent;
    const out = new Float32Array(request.width * request.height);
    // No source tile: sea level, as the real tool answers.
    if (request.sources.length === 0) return Promise.resolve(out);
    for (let row = 0; row < request.height; row++) {
      const y = maxY - (row + 0.5) * (maxY - minY) / request.height;
      for (let col = 0; col < request.width; col++) {
        const x = minX + (col + 0.5) * (maxX - minX) / request.width;
        out[row * request.width + col] = fakeElevationM(x, y);
      }
    }
    return Promise.resolve(out);
  }
}

const BASEMAP_TEST_BASE = "https://basemap.test/";
const BASEMAP_BUILDS_URL = `${BASEMAP_TEST_BASE}builds.json`;

/** `fetch` over a map of URL -> bytes; counts calls. HEAD on `-latest` redirects to `redirects`. */
export function fakeFetch(
  files: Record<string, Uint8Array>,
  redirects: Record<string, string> = {},
): typeof fetch & { calls: string[] } {
  const calls: string[] = [];
  const fn = (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    calls.push(`${init?.method ?? "GET"} ${url}`);
    const redirect = redirects[url];
    if (redirect !== undefined) {
      return Promise.resolve(
        new Response(null, { status: 302, headers: { location: redirect } }),
      );
    }
    const bytes = files[url];
    if (bytes === undefined && url.startsWith(BASEMAP_TEST_BASE)) {
      // The basemap host: every build answers the one-byte range request,
      // and the listing names the newest.
      if (url === BASEMAP_BUILDS_URL) {
        return Promise.resolve(Response.json([{ key: "20261224.pmtiles" }]));
      }
      if (/\/\d{8}\.pmtiles$/.test(url)) {
        return Promise.resolve(new Response("x", { status: 206 }));
      }
    }
    return Promise.resolve(
      bytes
        ? new Response(init?.method === "HEAD" ? null : bytes as BodyInit, {
          headers: { "content-length": String(bytes.byteLength) },
        })
        : new Response("missing", { status: 404 }),
    );
  };
  return Object.assign(fn, { calls }) as typeof fetch & { calls: string[] };
}

export type TestDeps = Omit<BuildDeps, "store" | "tools"> & {
  store: MemoryStore;
  tools: FakeTools;
  cleanup(): Promise<void>;
};

export async function makeDeps(
  overrides: Partial<Omit<BuildDeps, "store" | "tools">> = {},
): Promise<TestDeps> {
  const workDir = await Deno.makeTempDir({ prefix: "maps-test-" });
  const store = new MemoryStore();
  const tools = new FakeTools();
  const clock = { n: 0 };
  return {
    store,
    tools,
    config: {
      geofabrikBase: "https://geofabrik.test",
      basemapBase: "https://basemap.test",
      basemapBuildsUrl: BASEMAP_BUILDS_URL,
      landBase: "https://osmdata.test",
      demBase: "https://dem.test",
      limits: {
        maxBboxAreaKm2: 1_000,
        maxExtractBytes: 1_000_000,
        maxFeedBytes: 1_000_000,
      },
      workDir,
    },
    // Each call is one second later, so durations are deterministic.
    now: () =>
      Temporal.Instant.from("2026-12-23T12:00:00Z").add({ seconds: clock.n++ }),
    logger: silentLogger,
    fetchFn: fakeFetch({
      [TEST_EXTRACT_URL]: new TextEncoder().encode("osm extract bytes"),
      [TEST_FEED_URL]: Deno.readFileSync(MINI_GTFS),
      [TEST_LAND_URL]: new TextEncoder().encode("land polygons"),
      [TEST_DEM_URL]: new TextEncoder().encode("dem tile"),
    }),
    ...overrides,
    cleanup: () => Deno.remove(workDir, { recursive: true }),
  };
}

export const testRequest = (
  inputs: BuildInputs = TEST_INPUTS,
  buildId = "mb_test",
) => makeBuildRequest(buildId, inputs);

/** The entries that the transit and physical steps raise, without the availability and deck entries. */
export function stepEntries<
  E extends { code: string },
>(validation: readonly E[]): E[] {
  const codes = [
    "NO_STATIONS",
    "DEM_MISSING",
    "REVIEW_QUEUE_UNRESOLVED",
    "ORPHANED_DECISIONS",
  ];
  return validation.filter((v) => codes.includes(v.code));
}
