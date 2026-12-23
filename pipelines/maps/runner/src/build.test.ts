import { assert, assertEquals, assertRejects } from "@std/assert";
import {
  MapBundle,
  MapManifest,
  parseArtifactKey,
  sha256Hex,
} from "@jetlag/geo/format";
import type { BuildEventBody } from "@jetlag/maps-protocol";
import { objectKey, runBuild } from "./build.ts";
import { StepFailure } from "./errors.ts";
import {
  fakeFetch,
  makeDeps,
  TEST_EXTRACT_URL,
  TEST_INPUTS,
  type TestDeps,
  testRequest,
} from "./testing.ts";

async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(
    new DecompressionStream("gzip"),
  );
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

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
    // Bundle, basemap, candidates file, manifest, pack.
    assertEquals(artifacts.length, 5);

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

    // The bundle is a valid, empty map.
    const bundleFile = manifest.files.find((f) => f.role === "bundle")!;
    assert(bundleFile.status === "present");
    const json = JSON.parse(
      new TextDecoder().decode(
        await gunzip(deps.store.objects.get(objectKey(bundleFile.path))!),
      ),
    );
    const bundle = MapBundle.parse(json);
    assertEquals(bundle.stats.stationCount, 0);
    assertEquals(bundle.validation.map((v) => v.code), ["NO_STATIONS"]);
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

    // Layer step reported a count, nothing coordinates-like.
    const layers = events.find((e) =>
      e.type === "step.progress" && e.step === "layers"
    );
    assertEquals(layers?.type === "step.progress" && layers.count, 3);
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
    // Only the header timestamp was read.
    assertEquals(deps.tools.calls.slice(toolCalls), ["replicationTimestamp"]);
    // The skipped steps still report, as cached, so a progress bar completes.
    const finished = events.filter((e) => e.type === "step.finished");
    assertEquals(finished.length, 8);
    assert(
      finished.slice(2).every((e) => e.type === "step.finished" && e.cached),
    );
    // The extract came from S3, not from Geofabrik, the second time.
    assertEquals(
      (deps.fetchFn as ReturnType<typeof fakeFetch>).calls.length,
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
      (deps.fetchFn as ReturnType<typeof fakeFetch>).calls.length,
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

Deno.test("a build whose manifest is missing a file is rebuilt", async () => {
  const deps = await makeDeps();
  try {
    const first = await runBuild(await testRequest(), deps, () => {});
    const basemap = [...deps.store.objects.keys()].find((k) =>
      k.endsWith(".pmtiles")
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
    { [TEST_EXTRACT_URL]: new TextEncoder().encode("osm extract bytes") },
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
    assertEquals(fetchFn.calls, [
      "HEAD https://geofabrik.test/europe/testland/testland-latest.osm.pbf",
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
    // Nothing was cached.
    assertEquals(deps.store.writes, []);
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
