import {
  type BuildInputs,
  makeBuildRequest,
  TransitInputs,
} from "@jetlag/maps-protocol";
import { runBuild } from "./build.ts";
import type { RunnerConfig } from "./config.ts";
import { createLogger } from "./log.ts";
import { PHYSICAL_INPUTS, physicalSelftest } from "./physical/selftest.ts";
import { assertCutChangesNothing } from "./clip-equivalence.ts";
import { assertMirrorChangesNothing } from "./mirror/selftest.ts";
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
  transit: TransitInputs.parse({
    feeds: [{
      catalog: "manual",
      feedId: "fixture/mini",
      url: "https://fixtures.invalid/mini-gtfs.zip",
    }],
  }),
};

/** What the fixture's transit layer must come to: 6 stations, 3 lines, 6 patterns, 1 open question. */
const EXPECTED = {
  "layers.stations": 6,
  "layers.lines": 3,
  "layers.patterns": 6,
  "layers.review_queue": 1,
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
    | "geofabrikBase"
    | "basemapBase"
    | "basemapBuildsUrl"
    | "landBase"
    | "demBase"
    | "limits"
    | "workDir"
  > = {
    geofabrikBase: `${fixturesDir}/geofabrik`,
    basemapBase: `${fixturesDir}/protomaps`,
    basemapBuildsUrl: "",
    landBase: `${fixturesDir}/land`,
    demBase: `${fixturesDir}/dem`,
    limits: {
      maxBboxAreaKm2: 1_000,
      maxExtractBytes: 10 * 1024 * 1024,
      maxFeedBytes: 10 * 1024 * 1024,
    },
    workDir,
  };
  const now = () => Temporal.Now.instant();
  const logger = createLogger(now, () => {});
  const tools = new ProcessTools();
  const request = await makeBuildRequest("selftest", FIXTURE_INPUTS);

  // The feed is served from the fixtures; nothing leaves the machine.
  const fetchFn = ((input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    return url === FIXTURE_INPUTS.transit.feeds[0]!.url
      ? Deno.readFile(`${fixturesDir}/transit/mini-gtfs.zip`).then((bytes) =>
        new Response(bytes as BodyInit)
      )
      : fetch(input);
  }) as typeof fetch;

  const runOnce = async (): Promise<
    {
      events: string[];
      counts: Record<string, number>;
      cached: boolean;
      id: string;
    }
  > => {
    const events: string[] = [];
    const counts: Record<string, number> = {};
    const summary = await runBuild(
      request,
      { store, tools, config, now, logger, fetchFn },
      (body) => {
        events.push(
          body.type === "step.started" || body.type === "step.finished"
            ? `${body.type}:${body.step}`
            : body.type,
        );
        if (body.type === "step.progress" && body.code in EXPECTED) {
          counts[body.code] = body.count ?? -1;
        }
        log(JSON.stringify(body));
      },
    );
    return {
      events,
      counts,
      cached: summary.cached,
      id: summary.mapVersionId,
    };
  };

  try {
    const first = await runOnce();
    if (first.cached) throw new Error("first build was served from a cache");
    if (JSON.stringify(first.counts) !== JSON.stringify(EXPECTED)) {
      throw new Error(
        `unexpected transit layer: ${JSON.stringify(first.counts)}`,
      );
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
    // The physical layers on a place that has water, borders and streets.
    await physicalSelftest(
      { store: new MemoryStore(), tools, config, now, logger },
      log,
    );
    // Cutting the extract to the map first changes no published byte. The
    // fixture's objects reach 10 km past the border, beyond the near cut.
    for (
      const req of [
        request,
        await makeBuildRequest("selftest-physical", PHYSICAL_INPUTS),
      ]
    ) {
      await assertCutChangesNothing(req, {
        tools,
        config,
        now,
        logger,
        fetchFn,
      });
    }
    log("clip selftest ok: the cut extract builds the same objects");
    // Our copy of the planet, cut into pieces, builds the same maps.
    for (
      const [inputs, name] of [
        [FIXTURE_INPUTS, "fixture"],
        [PHYSICAL_INPUTS, "physical"],
      ] as const
    ) {
      await assertMirrorChangesNothing(
        inputs,
        `${fixturesDir}/geofabrik/test/${name}/${name}-261222.osm.pbf`,
        { tools, config, now, logger, fetchFn },
        log,
      );
    }
  } catch (error) {
    // The build error says which step failed; the causes say why.
    for (let e: unknown = error; e instanceof Error; e = e.cause) {
      const tail = "stderrTail" in e ? ` | ${String(e.stderrTail)}` : "";
      log(`selftest: ${e.name}: ${e.message}${tail}`);
    }
    throw error;
  } finally {
    await Deno.remove(workDir, { recursive: true }).catch(() => {});
  }
}
