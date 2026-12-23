import { type BuildInputs, makeBuildRequest } from "@jetlag/maps-protocol";
import { runBuild } from "./build.ts";
import type { RunnerConfig } from "./config.ts";
import { createLogger } from "./log.ts";
import { MemoryStore } from "./store.ts";
import { ProcessTools } from "./tools.ts";

/** Fixture map: a made-up place (`fixtures/README`), pinned dates, no network. */
export const FIXTURE_INPUTS: BuildInputs = {
  region: "test/fixture",
  extractDate: "2026-12-22",
  border: { bbox: [7.4, 43.7, 7.5, 43.8] },
  primaryTimeZone: "Europe/Monaco",
  basemapBuild: "20261222",
  basemapMaxZoom: 6,
};

/**
 * Builds the fixture map twice with the real tools and an in-memory store,
 * reading the fixtures from `fixturesDir`. The second build must reuse the
 * first. This checks that the image's tools work together (`maps-pipeline selftest`).
 */
export async function selftest(
  fixturesDir: string,
  log: (line: string) => void = console.log,
): Promise<void> {
  const workDir = await Deno.makeTempDir({ prefix: "maps-selftest-" });
  const store = new MemoryStore();
  const config: Pick<
    RunnerConfig,
    "geofabrikBase" | "basemapBase" | "limits" | "workDir"
  > = {
    geofabrikBase: `${fixturesDir}/geofabrik`,
    basemapBase: `${fixturesDir}/protomaps`,
    limits: { maxBboxAreaKm2: 1_000, maxExtractBytes: 10 * 1024 * 1024 },
    workDir,
  };
  const now = () => Temporal.Now.instant();
  const logger = createLogger(now, () => {});
  const tools = new ProcessTools();
  const request = await makeBuildRequest("selftest", FIXTURE_INPUTS);

  const runOnce = async (): Promise<
    { events: string[]; stations: number; cached: boolean; id: string }
  > => {
    const events: string[] = [];
    let stations = -1;
    const summary = await runBuild(
      request,
      { store, tools, config, now, logger },
      (body) => {
        events.push(
          body.type === "step.started" || body.type === "step.finished"
            ? `${body.type}:${body.step}`
            : body.type,
        );
        if (
          body.type === "step.progress" && body.code === "layers.rail_stations"
        ) {
          stations = body.count ?? -1;
        }
        log(JSON.stringify(body));
      },
    );
    return {
      events,
      stations,
      cached: summary.cached,
      id: summary.mapVersionId,
    };
  };

  try {
    const first = await runOnce();
    if (first.cached) throw new Error("first build was served from a cache");
    if (first.stations !== 1) {
      throw new Error(`expected 1 railway station, got ${first.stations}`);
    }
    const writes = store.writes.length;
    const second = await runOnce();
    if (!second.cached || second.id !== first.id) {
      throw new Error("second build did not reuse the first");
    }
    if (store.writes.length !== writes) {
      throw new Error("second build wrote objects");
    }
    log(
      `selftest ok: ${first.id}, ${store.writes.length} objects, second build cached`,
    );
  } finally {
    await Deno.remove(workDir, { recursive: true }).catch(() => {});
  }
}
