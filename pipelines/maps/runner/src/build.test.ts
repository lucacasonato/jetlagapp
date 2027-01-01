import { assert, assertEquals, assertRejects } from "@std/assert";
import {
  MapBundle,
  MapManifest,
  parseArtifactKey,
  sha256Hex,
  TRANSIT_MODES,
} from "@jetlag/geo/format";
import type { BuildEventBody } from "@jetlag/maps-protocol";
import { frameBoxOf, nearBoxOf, objectKey, runBuild } from "./build.ts";
import { pad } from "./features/step.ts";
import { expandBbox } from "./physical/geometry.ts";
import { PIPELINE_VERSION } from "./config.ts";
import { StepFailure } from "./errors.ts";
import {
  COPERNICUS_ATTRIBUTION,
  STREET_BUFFER_M,
} from "./physical/constants.ts";
import { DEM_SNAPSHOT_ID } from "./physical/mod.ts";
import { TransitInputs } from "@jetlag/maps-protocol";
import { QUESTIONS } from "@jetlag/rules";
import { METRO_OPL } from "./transit/testing.ts";
import {
  fakeFetch,
  makeDeps,
  MINI_GTFS,
  stepEntries,
  TEST_DEM_URL,
  TEST_EXTRACT_URL,
  TEST_FEED,
  TEST_FEED_URL,
  TEST_INPUTS,
  TEST_LAND_URL,
  type TestDeps,
  testRequest,
} from "./testing.ts";

async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(
    new DecompressionStream("gzip"),
  );
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

const geofabrikCalls = (fetchFn: { calls: string[] }) =>
  fetchFn.calls.filter((c) => c.includes("geofabrik.test"));

const names = (events: BuildEventBody[]) =>
  events
    .filter((e) => e.type === "step.started" || e.type === "step.finished")
    .map((e) => `${e.type}:${"step" in e ? e.step : ""}`);

Deno.test("a build writes content-addressed artifacts and the manifest last", async () => {
  const deps = await makeDeps();
  try {
    const events: BuildEventBody[] = [];
    const summary = await runBuild(
      await testRequest(),
      deps,
      (e) => events.push(e),
    );

    assertEquals(
      names(events).filter((n) => n.startsWith("step.started")),
      [
        "step.started:snapshot",
        "step.started:extract",
        "step.started:clip",
        "step.started:layers",
        "step.started:bundle",
        "step.started:basemap",
        "step.started:publish",
        "step.started:pack",
      ],
    );
    assertEquals(summary.cached, false);

    // `publish` writes the manifest last, so it marks finished artifacts. The pack follows.
    const written = deps.store.writes;
    assert(written.at(-1)!.endsWith(".pack.json"));
    assert(written.at(-2)!.endsWith(".manifest.json"));
    const prefix = `pm/${summary.mapVersionId}/`;
    const artifacts = written.filter((k) => k.startsWith(prefix));
    // Bundle, five layer files, the DEM, basemap, candidates file, manifest, pack.
    assertEquals(artifacts.length, 11);

    const manifestKey = objectKey(summary.manifestPath);
    const manifestBytes = deps.store.objects.get(manifestKey)!;
    assertEquals(await sha256Hex(manifestBytes), summary.manifestSha256);
    const manifest = MapManifest.parse(
      JSON.parse(new TextDecoder().decode(manifestBytes)),
    );
    assertEquals(manifest.mapVersionId, summary.mapVersionId);
    for (const file of manifest.files) {
      if (file.status !== "present") continue;
      // `maps/pm/{id}/{sha}.{ext}`: bucket `maps`, and the object is there.
      const bytes = deps.store.objects.get(objectKey(file.path))!;
      assertEquals(bytes.byteLength, file.bytes);
      assertEquals(await sha256Hex(bytes), file.sha256);
      assertEquals(parseArtifactKey(file.path)?.sha256, file.sha256);
    }
    assertEquals(manifest.sizes.basemapBytesByMaxZoom, { "15": 13 });

    // The bundle is valid and holds the stations of the OSM fixture.
    const bundleFile = manifest.files.find((f) => f.role === "bundle")!;
    assert(bundleFile.status === "present");
    const json = JSON.parse(
      new TextDecoder().decode(
        await gunzip(deps.store.objects.get(objectKey(bundleFile.path))!),
      ),
    );
    const bundle = MapBundle.parse(json);
    assertEquals(bundle.stats.stationCount, 3);
    assertEquals(stepEntries(bundle.validation), []);
    assertEquals(bundle.primaryTimeZone, "Europe/Monaco");

    // The extract is cached with a sidecar.
    assert(
      deps.store.objects.has(
        "sources/osm/europe/testland/testland-261222.osm.pbf",
      ),
    );
    assert(
      deps.store.objects.has(
        "sources/osm/europe/testland/testland-261222.osm.pbf.json",
      ),
    );

    // The layer step reports counts and nothing that locates a place.
    const counts = Object.fromEntries(
      events.flatMap((e) =>
        e.type === "step.progress" && e.step === "layers" &&
          e.count !== undefined
          ? [[e.code, e.count]]
          : []
      ),
    );
    assertEquals(counts["layers.stations"], 3);
    assertEquals(counts["layers.lines"], 1);
    assertEquals(counts["layers.patterns"], 1);
    // The work directory is gone.
    assertEquals([...Deno.readDirSync(deps.config.workDir)].length, 0);
  } finally {
    await deps.cleanup();
  }
});

Deno.test("building the same inputs again reuses everything", async () => {
  const deps = await makeDeps();
  try {
    const first = await runBuild(await testRequest(), deps, () => {});
    const writes = deps.store.writes.length;
    const toolCalls = deps.tools.calls.length;

    const events: BuildEventBody[] = [];
    const second = await runBuild(
      await testRequest(),
      deps,
      (e) => events.push(e),
    );
    assertEquals(second.mapVersionId, first.mapVersionId);
    assertEquals(second.manifestPath, first.manifestPath);
    assertEquals(second.cached, true);
    assertEquals(deps.store.writes.length, writes);
    // No tool ran: the cached cuts carry the region's timestamp.
    assertEquals(deps.tools.calls.slice(toolCalls), []);
    // The skipped steps still report, as cached, so a progress bar completes.
    const finished = events.filter((e) => e.type === "step.finished");
    assertEquals(finished.length, 8);
    assert(
      finished.slice(2).every((e) => e.type === "step.finished" && e.cached),
    );
    // The extract came from S3, not from Geofabrik, the second time.
    assertEquals(
      geofabrikCalls(deps.fetchFn as ReturnType<typeof fakeFetch>).length,
      1,
    );
  } finally {
    await deps.cleanup();
  }
});

Deno.test("another basemap build is a new version but reuses the cached extract", async () => {
  const deps = await makeDeps();
  try {
    const first = await runBuild(await testRequest(), deps, () => {});
    const other = await runBuild(
      await testRequest({ ...TEST_INPUTS, basemapBuild: "20261223" }),
      deps,
      () => {},
    );
    assert(other.mapVersionId !== first.mapVersionId);
    assertEquals(other.cached, false);
    assertEquals(
      geofabrikCalls(deps.fetchFn as ReturnType<typeof fakeFetch>).length,
      1,
    );
    // The land polygons came from the S3 cache as well.
    assertEquals(
      (deps.fetchFn as ReturnType<typeof fakeFetch>).calls.filter((c) =>
        c.includes("osmdata.test")
      ).length,
      1,
    );
    // The bundle differs only by version id, but both versions carry their own files.
    assert(
      deps.store.objects.has(
        objectKey(other.manifestPath),
      ),
    );
  } finally {
    await deps.cleanup();
  }
});

function snapshotBuildOf(
  deps: TestDeps,
  summary: { manifestPath: string },
): string {
  const manifest = MapManifest.parse(
    JSON.parse(
      new TextDecoder().decode(
        deps.store.objects.get(objectKey(summary.manifestPath))!,
      ),
    ),
  );
  return manifest.sourceSnapshot.basemapBuild;
}

Deno.test("a pinned basemap build that is served is used as it is", async () => {
  const deps = await makeDeps();
  try {
    const events: BuildEventBody[] = [];
    const summary = await runBuild(
      await testRequest(),
      deps,
      (e) => events.push(e),
    );
    assertEquals(
      deps.tools.basemapSource,
      "https://basemap.test/20261222.pmtiles",
    );
    assertEquals(snapshotBuildOf(deps, summary), "20261222");
    assert(
      !events.some((e) => "code" in e && e.code.includes("basemap_build")),
    );
  } finally {
    await deps.cleanup();
  }
});

Deno.test("a draft without a basemap build resolves to the newest and records it on the version", async () => {
  const deps = await makeDeps();
  try {
    const { basemapBuild: _, ...unpinned } = TEST_INPUTS;
    const summary = await runBuild(
      await testRequest(unpinned),
      deps,
      () => {},
    );
    // The test listing names 20261224 as the newest build.
    assertEquals(
      deps.tools.basemapSource,
      "https://basemap.test/20261224.pmtiles",
    );
    assertEquals(snapshotBuildOf(deps, summary), "20261224");
  } finally {
    await deps.cleanup();
  }
});

Deno.test("a pinned basemap build that Protomaps no longer serves is replaced by the newest", async () => {
  const deps = await makeDeps();
  const served = deps.fetchFn!;
  deps.fetchFn = (input, init) =>
    String(input).endsWith("/20261222.pmtiles")
      ? Promise.resolve(new Response("gone", { status: 404 }))
      : served(input, init);
  try {
    const events: BuildEventBody[] = [];
    const summary = await runBuild(
      await testRequest(),
      deps,
      (e) => events.push(e),
    );
    assertEquals(
      deps.tools.basemapSource,
      "https://basemap.test/20261224.pmtiles",
    );
    assertEquals(snapshotBuildOf(deps, summary), "20261224");
    assert(
      events.some((e) =>
        "code" in e && e.code === "extract.basemap_build_replaced"
      ),
    );
  } finally {
    await deps.cleanup();
  }
});

Deno.test("a rebuild with the same border reuses the cut and not the region", async () => {
  const deps = await makeDeps();
  try {
    const first = await runBuild(await testRequest(), deps, () => {});
    const calls = deps.tools.calls.length;
    const scripts = deps.tools.scripts.length;
    const downloads: string[] = [];
    const store = deps.store;
    const downloadTo = store.downloadTo.bind(store);
    store.downloadTo = (key, path) => {
      downloads.push(key);
      return downloadTo(key, path);
    };
    const events: BuildEventBody[] = [];
    const other = await runBuild(
      await testRequest({ ...TEST_INPUTS, basemapBuild: "20261223" }),
      deps,
      (e) => events.push(e),
    );
    assert(other.mapVersionId !== first.mapVersionId);
    // Same region file, same timestamp: only the basemap changed the snapshot.
    const later = deps.tools.calls.slice(calls);
    assert(!later.includes("replicationTimestamp"));
    // The coastline's stages (the water and the width tests) come from the bucket.
    const laterScripts = deps.tools.scripts.slice(scripts);
    assert(!laterScripts.some((s) => s.includes("water_coarse")));
    assert(laterScripts.some((s) => s.includes("coastline_out")));
    assert(downloads.some((k) => k.startsWith("sources/coast/")));
    assertEquals(deps.tools.extracts.length, 2 * 4 - 2);
    assert(!downloads.some((k) => k.startsWith("sources/osm/")));
    assert(downloads.some((k) => k.endsWith("/near.osm.pbf")));
    const clip = events.find((e) =>
      e.type === "step.finished" && e.step === "clip"
    );
    assert(clip?.type === "step.finished" && clip.cached);
  } finally {
    await deps.cleanup();
  }
});

Deno.test("a build whose manifest is missing a file is rebuilt", async () => {
  const deps = await makeDeps();
  try {
    const first = await runBuild(await testRequest(), deps, () => {});
    const basemap = [...deps.store.objects.keys()].find((k) =>
      k.startsWith("pm/") && k.endsWith(".pmtiles")
    )!;
    deps.store.objects.delete(basemap);
    const again = await runBuild(await testRequest(), deps, () => {});
    assertEquals(again.mapVersionId, first.mapVersionId);
    assertEquals(again.cached, false);
    assert(deps.store.objects.has(basemap));
  } finally {
    await deps.cleanup();
  }
});

Deno.test("the latest extract is resolved from Geofabrik's redirect", async () => {
  const fetchFn = fakeFetch(
    {
      [TEST_EXTRACT_URL]: new TextEncoder().encode("osm extract bytes"),
      [TEST_LAND_URL]: new TextEncoder().encode("land polygons"),
      [TEST_DEM_URL]: new TextEncoder().encode("dem tile"),
    },
    {
      "https://geofabrik.test/europe/testland/testland-latest.osm.pbf":
        "https://geofabrik.test/europe/testland/testland-261222.osm.pbf",
    },
  );
  const deps = await makeDeps({ fetchFn });
  try {
    const { extractDate: _, ...latest } = TEST_INPUTS;
    const summary = await runBuild(
      await testRequest(latest),
      deps,
      () => {},
    );
    assertEquals(summary.cached, false);
    assertEquals(geofabrikCalls(fetchFn), [
      "HEAD https://geofabrik.test/europe/testland/testland-latest.osm.pbf",
      `GET ${TEST_EXTRACT_URL}`,
    ]);
  } finally {
    await deps.cleanup();
  }
});

Deno.test("the latest extract follows Geofabrik's folder redirect first", async () => {
  const fetchFn = fakeFetch(
    {
      [TEST_EXTRACT_URL]: new TextEncoder().encode("osm extract bytes"),
      [TEST_LAND_URL]: new TextEncoder().encode("land polygons"),
      [TEST_DEM_URL]: new TextEncoder().encode("dem tile"),
    },
    {
      "https://geofabrik.test/europe/testland/testland-latest.osm.pbf":
        "https://geofabrik.test/europe/testland/testland/testland-latest.osm.pbf",
      "https://geofabrik.test/europe/testland/testland/testland-latest.osm.pbf":
        "https://geofabrik.test/europe/testland/testland-261222.osm.pbf",
    },
  );
  const deps = await makeDeps({ fetchFn });
  try {
    const { extractDate: _, ...latest } = TEST_INPUTS;
    const summary = await runBuild(await testRequest(latest), deps, () => {});
    assertEquals(summary.cached, false);
    assertEquals(geofabrikCalls(fetchFn), [
      "HEAD https://geofabrik.test/europe/testland/testland-latest.osm.pbf",
      "HEAD https://geofabrik.test/europe/testland/testland/testland-latest.osm.pbf",
      `GET ${TEST_EXTRACT_URL}`,
    ]);
  } finally {
    await deps.cleanup();
  }
});

async function failure(
  deps: TestDeps,
  inputs = TEST_INPUTS,
): Promise<StepFailure> {
  const error = await assertRejects(async () =>
    await runBuild(await testRequest(inputs), deps, () => {})
  );
  assert(error instanceof StepFailure);
  return error;
}

Deno.test("a border above the size cap fails in the first step", async () => {
  const deps = await makeDeps();
  try {
    const error = await failure(deps, {
      ...TEST_INPUTS,
      border: { bbox: [0, 40, 10, 50] },
    });
    assertEquals(error.step, "snapshot");
    assertEquals(error.failure.code, "map.too_large");
    assertEquals(deps.tools.calls, []);
  } finally {
    await deps.cleanup();
  }
});

Deno.test("an extract above the size cap fails while downloading", async () => {
  const deps = await makeDeps({
    fetchFn: fakeFetch({ [TEST_EXTRACT_URL]: new Uint8Array(2_000_000) }),
  });
  try {
    const error = await failure(deps);
    assertEquals(error.step, "extract");
    assertEquals(error.failure.code, "map.too_large");
    // The extract was not cached (the basemap cut, fetched meanwhile, may be).
    assertEquals(
      deps.store.writes.filter((k) => k.startsWith("sources/osm/")),
      [],
    );
  } finally {
    await deps.cleanup();
  }
});

Deno.test("a missing extract is a source failure", async () => {
  const deps = await makeDeps({ fetchFn: fakeFetch({}) });
  try {
    const error = await failure(deps);
    assertEquals(error.step, "extract");
    assertEquals(error.failure.code, "source.unavailable");
  } finally {
    await deps.cleanup();
  }
});

Deno.test("a tool failure names the step but carries no tool output", async () => {
  const deps = await makeDeps();
  deps.tools.failOn = "clip";
  try {
    const error = await failure(deps);
    assertEquals(error.step, "clip");
    assertEquals(error.failure.code, "tool.failed");
    assertEquals(error.failure.params, { tool: "osmium" });
  } finally {
    await deps.cleanup();
  }
});

// ---- The transit layer in a build (MAP-03) ----

const withTransit = (transit: Record<string, unknown>) => ({
  ...TEST_INPUTS,
  transit: TransitInputs.parse(transit),
});

async function bundleOf(
  deps: TestDeps,
  summary: { manifestPath: string },
): Promise<{ bundle: MapBundle; manifest: MapManifest }> {
  const manifest = MapManifest.parse(
    JSON.parse(
      new TextDecoder().decode(
        deps.store.objects.get(objectKey(summary.manifestPath))!,
      ),
    ),
  );
  const file = manifest.files.find((f) => f.role === "bundle")!;
  assert(file.status === "present");
  const bytes = await gunzip(deps.store.objects.get(objectKey(file.path))!);
  return {
    bundle: MapBundle.parse(JSON.parse(new TextDecoder().decode(bytes))),
    manifest,
  };
}

const feedFetches = (deps: TestDeps) =>
  (deps.fetchFn as ReturnType<typeof fakeFetch>).calls.filter((c) =>
    c.endsWith(TEST_FEED_URL)
  ).length;

Deno.test("a build with a feed: stations, lines and patterns, the feed version and its attribution", async () => {
  const deps = await makeDeps();
  try {
    const zipSha = await sha256Hex(await Deno.readFile(MINI_GTFS));
    const summary = await runBuild(
      await testRequest(withTransit({ feeds: [TEST_FEED] })),
      deps,
      () => {},
    );
    assertEquals(summary.stationCount, 6);
    const { bundle, manifest } = await bundleOf(deps, summary);
    assertEquals(bundle.stations.id.length, 6);
    assertEquals(bundle.lines.id.length, 3);
    assertEquals(bundle.patterns.line.length, 6);
    // The feed is part of the source snapshot, by content hash.
    assertEquals(
      manifest.sourceSnapshot.feeds.map((f) => [f.catalog, f.feedId, f.sha256]),
      [["manual", "fixture/mini", zipSha]],
    );
    // Attribution: OSM, the basemap, the feed (named after its agency, no licence recorded) and the DEM.
    assertEquals(bundle.attribution.map((a) => [a.id, a.kind, a.text]), [
      ["osm", "osm", "© OpenStreetMap contributors"],
      ["protomaps", "basemap", "Protomaps"],
      ["feed:fixture/mini", "feed", "Fixture Transit Co"],
      ["dem", "dem", COPERNICUS_ATTRIBUTION],
    ]);
    // The zip is cached by hash for later builds.
    assert(deps.store.objects.has(`sources/gtfs/${zipSha}.zip`));
    assertEquals(stepEntries(bundle.validation).map((v) => v.code), [
      "REVIEW_QUEUE_UNRESOLVED",
    ]);
  } finally {
    await deps.cleanup();
  }
});

Deno.test("a changed feed is a new version, an unchanged one is the same", async () => {
  const zip = await Deno.readFile(MINI_GTFS);
  const deps = await makeDeps();
  try {
    const request = await testRequest(withTransit({ feeds: [TEST_FEED] }));
    const a = await runBuild(request, deps, () => {});
    const again = await runBuild(request, deps, () => {});
    assertEquals([again.mapVersionId, again.cached], [a.mapVersionId, true]);

    // Same inputs, but the publisher has a new file (one byte more; still a zip).
    const changed = {
      ...deps,
      fetchFn: fakeFetch({
        [TEST_EXTRACT_URL]: new TextEncoder().encode("osm extract bytes"),
        [TEST_LAND_URL]: new TextEncoder().encode("land polygons"),
        [TEST_DEM_URL]: new TextEncoder().encode("dem tile"),
        [TEST_FEED_URL]: new Uint8Array([...zip, 0]),
      }),
    };
    const b = await runBuild(request, changed, () => {});
    assert(b.mapVersionId !== a.mapVersionId);
    assertEquals(b.cached, false);
  } finally {
    await deps.cleanup();
  }
});

Deno.test("a feed pinned by hash is not fetched again", async () => {
  const deps = await makeDeps();
  try {
    const sha256 = await sha256Hex(await Deno.readFile(MINI_GTFS));
    const transit = withTransit({ feeds: [{ ...TEST_FEED, sha256 }] });
    await runBuild(await testRequest(transit), deps, () => {});
    assertEquals(feedFetches(deps), 1);
    // Another basemap build is a new version; the feed comes from the cache.
    await runBuild(
      await testRequest({ ...transit, basemapBuild: "20261223" }),
      deps,
      () => {},
    );
    assertEquals(feedFetches(deps), 1);
  } finally {
    await deps.cleanup();
  }
});

Deno.test("author overrides are part of the version and are applied again on every build", async () => {
  const deps = await makeDeps();
  try {
    const overrides = {
      stations: [{ ref: "gtfs:fixture/mini:S3", rename: "Summit" }],
      merges: [{ refs: ["gtfs:fixture/mini:S6", "gtfs:fixture/mini:S6o"] }],
    };
    const plain = await runBuild(
      await testRequest(withTransit({ feeds: [TEST_FEED] })),
      deps,
      () => {},
    );
    const edited = await runBuild(
      await testRequest(withTransit({ feeds: [TEST_FEED], overrides })),
      deps,
      () => {},
    );
    assert(edited.mapVersionId !== plain.mapVersionId);
    assertEquals(edited.stationCount, 5);
    const names = (b: MapBundle) => b.stations.name.map((i) => b.strings[i]);
    const { bundle } = await bundleOf(deps, edited);
    assert(names(bundle).includes("Summit"));
    assertEquals(stepEntries(bundle.validation), []);

    // Rebuilt from other data (no OSM this time): the decisions that name GTFS stops still apply.
    const rebuilt = await runBuild(
      await testRequest(
        withTransit({
          feeds: [TEST_FEED],
          overrides,
          osm: { enabled: false },
        }),
      ),
      deps,
      () => {},
    );
    const gtfsOnly = await bundleOf(deps, rebuilt);
    assert(names(gtfsOnly.bundle).includes("Summit"));
    assertEquals(gtfsOnly.bundle.stats.stationCount, 4);
    // Station ids come from the stops, so a station that is in both builds keeps its id.
    const idOf = (b: MapBundle, name: string) =>
      b.stations.id[b.stations.name.findIndex((i) => b.strings[i] === name)];
    assertEquals(idOf(gtfsOnly.bundle, "Summit"), idOf(bundle, "Summit"));

    // A decision about something that is not there any more is reported, not applied.
    const orphan = await runBuild(
      await testRequest(withTransit({
        feeds: [TEST_FEED],
        overrides: { stations: [{ ref: "osm:n12345", rename: "Nowhere" }] },
      })),
      deps,
      () => {},
    );
    const reported = await bundleOf(deps, orphan);
    assertEquals(stepEntries(reported.bundle.validation).map((v) => v.code), [
      "REVIEW_QUEUE_UNRESOLVED",
      "ORPHANED_DECISIONS",
    ]);
  } finally {
    await deps.cleanup();
  }
});

Deno.test("a broken feed fails the build with a code, not with its contents", async () => {
  const deps = await makeDeps({
    fetchFn: fakeFetch({
      [TEST_EXTRACT_URL]: new TextEncoder().encode("osm extract bytes"),
      [TEST_FEED_URL]: new TextEncoder().encode("this is not a zip file"),
    }),
  });
  try {
    const error = await failure(deps, withTransit({ feeds: [TEST_FEED] }));
    assertEquals(error.step, "layers");
    assertEquals(error.failure.code, "input.invalid");
    assertEquals(error.failure.params, { reason: "zip", feed: "fixture/mini" });
  } finally {
    await deps.cleanup();
  }
});

// ---- The physical layers in a build (MAP-04b) ----

Deno.test("the manifest lists the physical layers, with sizes that add up", async () => {
  const deps = await makeDeps();
  try {
    const summary = await runBuild(await testRequest(), deps, () => {});
    const { bundle, manifest } = await bundleOf(deps, summary);
    const present = manifest.files.filter((f) => f.status === "present");
    const ids = present.map((f) => f.id);
    for (
      const id of [
        "layer:coastline",
        "layer:international_border",
        "layer:body_of_water",
        "streets",
        "dem",
      ]
    ) assert(ids.includes(id), id);
    for (const f of present) {
      if (f.id === "dem") assert(f.path.endsWith(".pmtiles"));
      else if (f.id.startsWith("layer:") || f.id === "streets") {
        assert(f.path.endsWith(".fgb"));
      }
    }
    assertEquals(
      present.filter((f) => f.part === "gameData").reduce(
        (n, f) => n + f.bytes,
        0,
      ),
      manifest.sizes.gameDataBytes,
    );
    assertEquals(manifest.sourceSnapshot.dem, DEM_SNAPSHOT_ID);
    assertEquals(manifest.pipelineVersion, PIPELINE_VERSION);

    // The bundle counts the features and credits the DEM.
    assertEquals(bundle.stats.featureCounts.coastline, 2);
    assertEquals(bundle.stats.featureCounts.street, 2);
    assert(bundle.attribution.some((a) => a.kind === "dem"));
    assert(!bundle.validation.some((v) => v.code === "DEM_MISSING"));
  } finally {
    await deps.cleanup();
  }
});

Deno.test("empty layers are absent in the manifest, with their reason", async () => {
  const deps = await makeDeps();
  deps.tools.layerFeatures = 0;
  try {
    const summary = await runBuild(await testRequest(), deps, () => {});
    const { manifest } = await bundleOf(deps, summary);
    const coast = manifest.files.find((f) => f.id === "layer:coastline")!;
    assert(
      coast.status === "absent" &&
        coast.reason === "no coast inside the border",
    );
    const ids = manifest.files.filter((f) => f.status === "present").map((f) =>
      f.id
    );
    assert(ids.includes("dem"));
    assert(!ids.includes("layer:coastline") && !ids.includes("streets"));
  } finally {
    await deps.cleanup();
  }
});

Deno.test("a map with no elevation tile says DEM_MISSING and credits no DEM", async () => {
  const deps = await makeDeps({
    fetchFn: fakeFetch({
      [TEST_EXTRACT_URL]: new TextEncoder().encode("osm extract bytes"),
      [TEST_LAND_URL]: new TextEncoder().encode("land polygons"),
    }),
  });
  try {
    const summary = await runBuild(await testRequest(), deps, () => {});
    const { bundle, manifest } = await bundleOf(deps, summary);
    assert(bundle.validation.some((v) => v.code === "DEM_MISSING"));
    assert(!bundle.attribution.some((a) => a.kind === "dem"));
    // The DEM file exists anyway: flat sea level.
    assertEquals(
      manifest.files.find((f) => f.id === "dem")?.status,
      "present",
    );
  } finally {
    await deps.cleanup();
  }
});

Deno.test("a build whose DEM file is gone is rebuilt", async () => {
  const deps = await makeDeps();
  try {
    const first = await runBuild(await testRequest(), deps, () => {});
    const { manifest } = await bundleOf(deps, first);
    const dem = manifest.files.find((f) => f.id === "dem")!;
    assert(dem.status === "present");
    deps.store.objects.delete(objectKey(dem.path));
    const again = await runBuild(await testRequest(), deps, () => {});
    assertEquals(again.cached, false);
    assert(deps.store.objects.has(objectKey(dem.path)));
  } finally {
    await deps.cleanup();
  }
});

Deno.test("missing land polygons fail the layers step", async () => {
  const deps = await makeDeps({
    fetchFn: fakeFetch({
      [TEST_EXTRACT_URL]: new TextEncoder().encode("osm extract bytes"),
    }),
  });
  try {
    const error = await failure(deps);
    assertEquals(error.step, "layers");
    assertEquals(error.failure.code, "source.unavailable");
    assertEquals(error.failure.params.source, "land");
  } finally {
    await deps.cleanup();
  }
});

/** The bundle and the candidates file a build published. */
async function published(deps: TestDeps, manifestPath: string) {
  const manifest = MapManifest.parse(
    JSON.parse(
      new TextDecoder().decode(
        deps.store.objects.get(objectKey(manifestPath))!,
      ),
    ),
  );
  const file = manifest.files.find((f) => f.role === "bundle")!;
  assert(file.status === "present");
  const bundle = MapBundle.parse(
    JSON.parse(
      new TextDecoder().decode(
        await gunzip(deps.store.objects.get(objectKey(file.path))!),
      ),
    ),
  );
  const key = [...deps.store.objects.keys()].find((k) =>
    k.endsWith(".candidates.json.gz")
  )!;
  const candidates = JSON.parse(
    new TextDecoder().decode(await gunzip(deps.store.objects.get(key)!)),
  ) as {
    review: {
      transit: unknown[];
      coastline: { id: string; decisions?: { id: string }[] }[];
      bodyOfWater: { ref: string; decisions?: { id: string }[] }[];
    };
    orphans: { features: unknown[] };
  };
  return { manifest, bundle, candidates };
}

Deno.test("a region without any station still builds: the bundle says so", async () => {
  // A place without railway stations, or without any stop: no stations, not a failed build.
  const deps = await makeDeps();
  try {
    const summary = await runBuild(
      await testRequest({
        ...TEST_INPUTS,
        transit: TransitInputs.parse({ osm: { enabled: false } }),
      }),
      deps,
      () => {},
    );
    assertEquals(summary.stationCount, 0);
    const { bundle } = await published(deps, summary.manifestPath);
    assertEquals(bundle.stations.id, []);
    assertEquals(
      stepEntries(bundle.validation).map((v) => [v.code, v.severity]),
      [["NO_STATIONS", "error"]],
    );
    // Every column of the feature index has the length of the station table: zero.
    assertEquals(bundle.featureIndex.elev.centerDm, []);
    assertEquals(bundle.featureIndex.near.landmass!.start, [0]);
    assertEquals(bundle.featureIndex.nearest.coastline!.dCm, []);
  } finally {
    await deps.cleanup();
  }
});

Deno.test("the review queues of every part go into the one candidates file", async () => {
  const deps = await makeDeps();
  try {
    deps.tools.coastReviewRows = [{
      id: "r1",
      included: false,
      lengthM: 1500,
      geometry: JSON.stringify({
        type: "LineString",
        coordinates: [[7.41, 43.71], [7.42, 43.71]],
      }),
    }];
    deps.tools.waterReviewRows = [
      { id: "a246", name: "Pond", areaM2: 400, lon: 7.45, lat: 43.75 },
    ];
    const summary = await runBuild(await testRequest(), deps, () => {});
    const { candidates } = await published(deps, summary.manifestPath);
    // The open items of both are validation warnings, with their counts.
    const { bundle } = await published(deps, summary.manifestPath);
    const queue = bundle.validation.find((v) =>
      v.code === "REVIEW_QUEUE_UNRESOLVED"
    )!;
    assertEquals(queue.severity, "warning");
    assertEquals([queue.params.coastline, queue.params.water], [1, 1]);
    assertEquals(candidates.review.coastline.map((c) => c.id), ["r1"]);
    assertEquals(candidates.review.bodyOfWater.map((w) => w.ref), [
      "osm:w123",
    ]);
    assert(Array.isArray(candidates.review.transit));
  } finally {
    await deps.cleanup();
  }
});

Deno.test("decisions on coastline and water items answer the review queue, and the lost ones are orphans", async () => {
  const deps = await makeDeps();
  try {
    deps.tools.coastReviewRows = [{
      id: "r1",
      included: false,
      lengthM: 1500,
      geometry: JSON.stringify({
        type: "LineString",
        coordinates: [[7.41, 43.71], [7.42, 43.71]],
      }),
    }];
    deps.tools.waterReviewRows = [
      { id: "a246", name: "Pond", areaM2: 400, lon: 7.45, lat: 43.75 },
    ];
    const stamp = { by: "user_1", at: "2026-12-25T10:00:00Z" };
    const decisions = [
      {
        ...stamp,
        id: "d1",
        action: "accept" as const,
        category: "coastline" as const,
        target: "r1",
      },
      {
        ...stamp,
        id: "d2",
        action: "reject" as const,
        category: "body_of_water" as const,
        target: "osm:w123",
      },
      {
        ...stamp,
        id: "d3",
        action: "accept" as const,
        category: "coastline" as const,
        target: "r-gone",
      },
    ];
    const summary = await runBuild(
      await testRequest({ ...TEST_INPUTS, curation: { decisions } }),
      deps,
      () => {},
    );
    const { candidates, bundle } = await published(deps, summary.manifestPath);
    // Both items are answered, so the warning for open items is gone.
    assertEquals(
      bundle.validation.some((v) => v.code === "REVIEW_QUEUE_UNRESOLVED"),
      false,
    );
    assertEquals(
      candidates.review.coastline.map((c) => c.decisions?.map((d) => d.id)),
      [["d1"]],
    );
    assertEquals(
      candidates.review.bodyOfWater.map((w) => w.decisions?.map((d) => d.id)),
      [["d2"]],
    );
    assertEquals(candidates.orphans.features, [{
      decisionId: "d3",
      action: "accept",
      category: "coastline",
      target: "r-gone",
    }]);
    const orphans = bundle.validation.find((v) =>
      v.code === "ORPHANED_DECISIONS"
    );
    assertEquals(orphans?.params["count"], 1);
  } finally {
    await deps.cleanup();
  }
});

Deno.test("the feature index measures the stations to the layer files and the DEM", async () => {
  const deps = await makeDeps();
  try {
    // The fake reads the coastline file as one line, a little east of the stations.
    deps.tools.layerRows = {
      "coastline.fgb": [{
        id: "c1",
        geometry: {
          type: "MultiLineString",
          coordinates: [[[7.5, 43.6], [7.5, 43.9]]],
        },
      }],
    };
    const summary = await runBuild(await testRequest(), deps, () => {});
    const { bundle } = await published(deps, summary.manifestPath);
    const index = bundle.featureIndex;
    // The columns exist for all six fixed layers; the ones without features are empty.
    assertEquals(Object.keys(index.nearest).length, 6);
    assert(index.nearest.body_of_water!.feature.every((f) => f === -1));
    const coast = index.nearest.coastline!;
    assertEquals(coast.dCm.length, bundle.stations.id.length);
    assert(coast.dCm.every((d) => d > 0));
    assertEquals(bundle.strings[coast.feature[0]!], "c1");
    // The fake DEM is about 500 m up; the centre is stored in decimetres.
    const { centerDm, minAbsDm, maxAbsDm } = index.elev;
    assert(centerDm.every((d) => d > 1_000));
    centerDm.forEach((d, i) => {
      assert(minAbsDm[0]![i]! <= d && d <= maxAbsDm[0]![i]!);
    });
  } finally {
    await deps.cleanup();
  }
});

Deno.test("a build reports availability for every question, from what it produced", async () => {
  const deps = await makeDeps();
  try {
    const summary = await runBuild(await testRequest(), deps, () => {});
    const { bundle } = await bundleOf(deps, summary);
    const a = bundle.questionAvailability;
    assertEquals(Object.keys(a).length, QUESTIONS.length);
    // Layers with a file: available. Radar needs no layer.
    assertEquals(a["measuring.coastline"], { state: "available" });
    assertEquals(a["measuring.body_of_water"], { state: "available" });
    assertEquals(a["matching.street_or_path"], { state: "available" });
    assertEquals(a["measuring.sea_level"], { state: "available" });
    assertEquals(a["radar.r1"], { state: "available" });
    assertEquals(
      a["matching.transit_line"]!.state,
      bundle.patterns.line.length > 0 ? "available" : "disabled",
    );
    // MAP-04c layers: landmass has a file, the borders are absent (empty), not unbuilt.
    assertEquals(a["matching.landmass"], { state: "available" });
    assertEquals(a["measuring.admin_1_border"]!.state, "alwaysNull");
    // The disabled ones are listed as info entries.
    const disabled = bundle.validation.filter((v) =>
      v.code === "QUESTION_DISABLED"
    );
    assertEquals(
      disabled.length,
      Object.values(a).filter((x) => x.state === "disabled").length,
    );
    // The deck advice is in the bundle, and each code has an entry.
    assert(bundle.deckRecommendations.length > 0);
    for (const r of bundle.deckRecommendations) {
      assert(bundle.validation.some((v) => v.code === r.reason));
    }
  } finally {
    await deps.cleanup();
  }
});

Deno.test("empty layers make their questions alwaysNull, a missing DEM disables sea level", async () => {
  const deps = await makeDeps({
    fetchFn: fakeFetch({
      [TEST_EXTRACT_URL]: new TextEncoder().encode("osm extract bytes"),
      [TEST_LAND_URL]: new TextEncoder().encode("land polygons"),
    }),
  });
  deps.tools.layerFeatures = 0;
  try {
    const summary = await runBuild(await testRequest(), deps, () => {});
    const { bundle } = await bundleOf(deps, summary);
    const a = bundle.questionAvailability;
    assertEquals(a["measuring.coastline"], {
      state: "alwaysNull",
      reason: "category_empty",
      params: { layer: "coastline" },
    });
    assertEquals(a["matching.street_or_path"]!.reason, "street_layer_empty");
    assertEquals(a["measuring.sea_level"]!.reason, "dem_missing");
    assert(
      bundle.validation.some((v) =>
        v.code === "CATEGORY_EMPTY" && v.params.category === "coastline"
      ),
    );
    assert(
      bundle.deckRecommendations.some((r) =>
        r.card === "x_curse_seabird" && r.reason === "NO_WATER"
      ),
    );
  } finally {
    await deps.cleanup();
  }
});

Deno.test("an author override disables a question with their reason", async () => {
  const deps = await makeDeps();
  try {
    const request = await testRequest({
      ...TEST_INPUTS,
      questionOverrides: {
        "measuring.coastline": { disabled: true, authorReason: "Tidal flats" },
      },
    });
    const { bundle } = await bundleOf(
      deps,
      await runBuild(request, deps, () => {}),
    );
    assertEquals(bundle.questionAvailability["measuring.coastline"], {
      state: "disabled",
      reason: "author_disabled",
      authorReason: "Tidal flats",
    });
  } finally {
    await deps.cleanup();
  }
});

Deno.test("a map without a metro line says so: no file, an empty layer, no index entries", async () => {
  const deps = await makeDeps();
  try {
    const summary = await runBuild(await testRequest(), deps, () => {});
    const { manifest, bundle } = await published(deps, summary.manifestPath);
    const file = manifest.files.find((f) => f.id === "layer:metro_line")!;
    assert(file.status === "absent");
    assertEquals(file.reason, "no metro line on this map");
    assertEquals(
      Object.keys(bundle.featureIndex.nearest).filter((k) =>
        k.startsWith("metro_line:")
      ),
      [],
    );
    assertEquals(bundle.stats.featureCounts.metro_line, 0);
    assertEquals(
      bundle.questionAvailability["tentacle.metro_lines"]!.state,
      "alwaysNull",
    );
  } finally {
    await deps.cleanup();
  }
});

Deno.test("the metro line layer: a file, and a metro_line:<id> entry per line in the feature index", async () => {
  const deps = await makeDeps();
  try {
    deps.tools.transitOpl = METRO_OPL;
    const progress: string[] = [];
    const summary = await runBuild(await testRequest(), deps, (e) => {
      if (e.type === "step.progress") progress.push(`${e.code}:${e.count}`);
    });
    const { manifest, bundle } = await published(deps, summary.manifestPath);
    const file = manifest.files.find((f) => f.id === "layer:metro_line")!;
    assertEquals(file.status, "present");
    assert(progress.includes("layers.metro_line:2"));
    // Two lines are metro lines (subway and light rail); the tram is not.
    assertEquals(bundle.stats.featureCounts.metro_line, 2);
    const metro = ["metro", "light_rail"].map((m) =>
      TRANSIT_MODES.indexOf(m as "metro")
    );
    const ids = bundle.lines.id.filter((_, i) =>
      metro.includes(bundle.lines.mode[i]!)
    );
    assertEquals(ids.length, 2);
    const entries = Object.keys(bundle.featureIndex.nearest).filter((k) =>
      k.startsWith("metro_line:")
    );
    assertEquals(entries, ids.map((id) => `metro_line:${id}`).toSorted());
    for (const id of ids) {
      const cols = bundle.featureIndex.nearest[`metro_line:${id}`]!;
      assertEquals(cols.dCm.length, bundle.stations.id.length);
      // The feature of the layer is the line itself.
      assert(cols.feature.every((f) => bundle.strings[f] === id));
      assert(cols.dCm.every((d) => d >= 0));
    }
    assertEquals(
      bundle.questionAvailability["tentacle.metro_lines"],
      { state: "available" },
    );
  } finally {
    await deps.cleanup();
  }
});

const contains = (outer: readonly number[], inner: readonly number[]) =>
  outer[0]! <= inner[0]! && outer[1]! <= inner[1]! &&
  outer[2]! >= inner[2]! && outer[3]! >= inner[3]!;

Deno.test("the clip step cuts the extract to the frame, then the near box, before the layers", async () => {
  const deps = await makeDeps();
  try {
    await runBuild(await testRequest(), deps, () => {});
    const bbox = TEST_INPUTS.border.bbox;
    const [frame, near, ...rest] = deps.tools.extracts;
    // Both cuts keep multipolygons and boundaries whole.
    for (const cut of [frame!, near!]) {
      assertEquals(cut.strategy, "smart");
      assertEquals(cut.relationTypes, ["multipolygon", "boundary"]);
    }
    assertEquals(frame!.bbox, frameBoxOf(bbox));
    assertEquals(near!.bbox, nearBoxOf(bbox));
    assert(contains(frame!.bbox, near!.bbox));
    assert(contains(near!.bbox, expandBbox(bbox, STREET_BUFFER_M)));
    assert(contains(near!.bbox, pad(bbox)));
    // Physical cuts the same frame again, and its streets box from the near cut.
    assertEquals(rest.map((e) => e.bbox), [
      frameBoxOf(bbox),
      expandBbox(bbox, STREET_BUFFER_M),
    ]);
    const calls = deps.tools.calls;
    assert(calls.indexOf("clip") < calls.indexOf("exportTransit"));
  } finally {
    await deps.cleanup();
  }
});

Deno.test("the near box contains the categories' box near the poles", () => {
  const bbox: [number, number, number, number] = [10, 84.99, 11, 84.999];
  const near = nearBoxOf(bbox);
  assert(contains(near, pad(bbox)));
  assert(contains(near, expandBbox(bbox, STREET_BUFFER_M)));
});

Deno.test("building the layers in parallel publishes the same objects", async () => {
  const sequential = await makeDeps();
  const parallel = await makeDeps({ parallelLayers: true });
  try {
    const a = await runBuild(await testRequest(), sequential, () => {});
    const b = await runBuild(await testRequest(), parallel, () => {});
    assertEquals(b.manifestSha256, a.manifestSha256);
    assertEquals(
      [...parallel.store.objects.keys()].sort(),
      [...sequential.store.objects.keys()].sort(),
    );
  } finally {
    await sequential.cleanup();
    await parallel.cleanup();
  }
});
