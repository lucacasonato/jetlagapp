// Fakes for tests: tools that write small files, and a fetch that serves a map of URLs.
import {
  type BuildInputs,
  makeBuildRequest,
  TransitInputs,
} from "@jetlag/maps-protocol";
import type { BuildDeps } from "./build.ts";
import { silentLogger } from "./log.ts";
import { MemoryStore } from "./store.ts";
import type { FeatureTools } from "./features/tools.ts";
import { ToolError, type Tools } from "./tools.ts";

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

  /** The canned data is already inside the border: copy it. */
  async clip(input: string, output: string): Promise<void> {
    this.calls.push("clip");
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

export class FakeTools implements Tools {
  readonly calls: string[] = [];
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
    await Deno.copyFile(FIXTURE_OPL, path);
    return path;
  }

  async basemapExtract(
    _source: string,
    output: string,
  ): Promise<void> {
    this.#enter("basemapExtract");
    await Deno.writeTextFile(output, "basemap bytes");
  }

  versions(): Promise<Record<string, string>> {
    return Promise.resolve({});
  }
}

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
    }),
    ...overrides,
    cleanup: () => Deno.remove(workDir, { recursive: true }),
  };
}

export const testRequest = (
  inputs: BuildInputs = TEST_INPUTS,
  buildId = "mb_test",
) => makeBuildRequest(buildId, inputs);
