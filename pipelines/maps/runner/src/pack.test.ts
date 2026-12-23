import { assert, assertEquals } from "@std/assert";
import {
  type MapVersionId,
  PACK_CHUNK_BYTES,
  PackDelta,
  PackManifest,
  sha256Hex,
} from "@jetlag/geo/format";
import { makeBuildRequest } from "@jetlag/maps-protocol";
import type { BuildEventBody } from "@jetlag/maps-protocol";
import { objectKey, runBuild } from "./build.ts";
import { hashChunks } from "./pack.ts";
import { makeDeps, TEST_INPUTS, testRequest } from "./testing.ts";

const decode = <T>(bytes: Uint8Array | undefined, parse: (v: unknown) => T) =>
  parse(JSON.parse(new TextDecoder().decode(bytes!)));

Deno.test("a build publishes a pack manifest that lists every file", async () => {
  const deps = await makeDeps();
  try {
    const summary = await runBuild(await testRequest(), deps, () => {});
    assert(summary.pack);
    assertEquals(summary.delta, undefined);

    const bytes = deps.store.objects.get(objectKey(summary.pack.path))!;
    assertEquals(await sha256Hex(bytes), summary.pack.sha256);
    const pack = decode(bytes, PackManifest.parse);
    assertEquals(pack.mapVersionId, summary.mapVersionId);
    assertEquals(pack.files.map((f) => f.id), [
      "manifest",
      "bundle",
      "layer:coastline",
      "layer:international_border",
      "layer:landmass",
      "layer:body_of_water",
      "streets",
      "dem",
      "basemap",
    ]);

    // Every file is in the store with the listed hash and size.
    for (const file of pack.files) {
      const stored = deps.store.objects.get(objectKey(file.path))!;
      assertEquals(stored.byteLength, file.bytes);
      assertEquals(await sha256Hex(stored), file.sha256);
    }
    const manifest = pack.files.find((f) => f.role === "manifest")!;
    assertEquals(manifest.path, summary.manifestPath);

    // Size estimate: game data (manifest, bundle and the layer files) and basemap.
    const basemap = pack.files.find((f) => f.id === "basemap")!;
    const gameData = pack.files.filter((f) => f.id !== "basemap").reduce(
      (n, f) => n + f.bytes,
      0,
    );
    assertEquals(pack.sizes, {
      gameDataBytes: gameData,
      basemapBytes: basemap.bytes,
      totalBytes: gameData + basemap.bytes,
    });
    assertEquals(summary.pack.totalBytes, pack.sizes.totalBytes);
    assertEquals(basemap.chunk, undefined);
  } finally {
    await deps.cleanup();
  }
});

Deno.test("a new version publishes the delta from the previous one", async () => {
  const deps = await makeDeps();
  try {
    const first = await runBuild(await testRequest(), deps, () => {});
    const events: BuildEventBody[] = [];
    const second = await runBuild(
      await makeBuildRequest(
        "mb_2",
        { ...TEST_INPUTS, basemapBuild: "20261223" },
        first.mapVersionId,
      ),
      deps,
      (e) => events.push(e),
    );
    assert(first.pack && second.pack && second.delta);
    assertEquals(second.delta.from, first.mapVersionId);

    const delta = decode(
      deps.store.objects.get(objectKey(second.delta.path)),
      PackDelta.parse,
    );
    assertEquals(delta.from, first.mapVersionId);
    assertEquals(delta.to, second.mapVersionId);
    // The fake basemap and the physical layers have the same bytes in both
    // versions: reused, not downloaded.
    assertEquals(delta.reuse.map((r) => r.id), [
      "layer:coastline",
      "layer:international_border",
      "layer:landmass",
      "layer:body_of_water",
      "streets",
      "dem",
      "basemap",
    ]);
    assertEquals(delta.download.map((f) => f.id), ["manifest", "bundle"]);
    assertEquals(
      delta.remove.map((f) => f.id).sort(),
      ["bundle", "manifest"],
    );
    // Reused files are addressed under the new version, so the client can fetch them too.
    assert(delta.reuse[0]!.path.includes(second.mapVersionId));
    assertEquals(delta.sizes.basemapDownloadBytes, 0);
    assertEquals(
      delta.sizes.downloadBytes + delta.sizes.reuseBytes,
      delta.sizes.fullBytes,
    );
    assertEquals(second.delta.downloadBytes, delta.sizes.downloadBytes);
    assert(
      events.some((e) => e.type === "step.progress" && e.code === "pack.delta"),
    );

    // Running it again changes nothing.
    const writes = deps.store.writes.length;
    const again = await runBuild(
      await makeBuildRequest(
        "mb_2",
        { ...TEST_INPUTS, basemapBuild: "20261223" },
        first.mapVersionId,
      ),
      deps,
      () => {},
    );
    assertEquals(again.delta, second.delta);
    assertEquals(deps.store.writes.length, writes);
  } finally {
    await deps.cleanup();
  }
});

Deno.test("a changed basemap is downloaded again in the delta", async () => {
  const deps = await makeDeps();
  try {
    const first = await runBuild(await testRequest(), deps, () => {});
    deps.tools.basemapExtract = async (_source, output) => {
      await Deno.writeTextFile(output, "another basemap");
    };
    const second = await runBuild(
      await makeBuildRequest(
        "mb_2",
        { ...TEST_INPUTS, basemapBuild: "20261223" },
        first.mapVersionId,
      ),
      deps,
      () => {},
    );
    const delta = decode(
      deps.store.objects.get(objectKey(second.delta!.path)),
      PackDelta.parse,
    );
    // Only the basemap changed; the other files are reused.
    assert(!delta.reuse.some((r) => r.id === "basemap"));
    assertEquals(delta.download.map((f) => f.id).includes("basemap"), true);
    assertEquals(delta.sizes.basemapDownloadBytes, "another basemap".length);
  } finally {
    await deps.cleanup();
  }
});

Deno.test("no delta when the previous version has no pack", async () => {
  const deps = await makeDeps();
  try {
    const events: BuildEventBody[] = [];
    const summary = await runBuild(
      await makeBuildRequest(
        "mb_1",
        TEST_INPUTS,
        `mv_${"b".repeat(64)}` as MapVersionId,
      ),
      deps,
      (e) => events.push(e),
    );
    assert(summary.pack);
    assertEquals(summary.delta, undefined);
    assert(
      events.some((e) =>
        e.type === "step.progress" && e.code === "pack.no_previous"
      ),
    );
  } finally {
    await deps.cleanup();
  }
});

Deno.test("a published version that lost its pack gets it again", async () => {
  const deps = await makeDeps();
  try {
    const first = await runBuild(await testRequest(), deps, () => {});
    deps.store.objects.delete(objectKey(first.pack!.path));
    const events: BuildEventBody[] = [];
    const again = await runBuild(
      await testRequest(),
      deps,
      (e) => events.push(e),
    );
    // The artifacts were reused; only the pack was written, to the same address.
    assertEquals(again.cached, true);
    assertEquals(again.pack, first.pack);
    assert(deps.store.objects.has(objectKey(first.pack!.path)));
    const pack = events.find((e) =>
      e.type === "step.finished" && e.step === "pack"
    );
    assertEquals(pack?.type === "step.finished" && pack.cached, false);
  } finally {
    await deps.cleanup();
  }
});

Deno.test("large files get one hash per chunk", async () => {
  const dir = await Deno.makeTempDir({ prefix: "pack-test-" });
  try {
    const size = PACK_CHUNK_BYTES + 5;
    const data = new Uint8Array(size).map((_, i) => i % 251);
    await Deno.writeFile(`${dir}/big`, data);
    const hashes = await hashChunks(`${dir}/big`);
    assertEquals(hashes, [
      await sha256Hex(data.subarray(0, PACK_CHUNK_BYTES)),
      await sha256Hex(data.subarray(PACK_CHUNK_BYTES)),
    ]);

    // An exact multiple has no empty last chunk.
    await Deno.writeFile(`${dir}/exact`, data.subarray(0, PACK_CHUNK_BYTES));
    assertEquals((await hashChunks(`${dir}/exact`)).length, 1);
    await Deno.writeFile(`${dir}/empty`, new Uint8Array());
    assertEquals(await hashChunks(`${dir}/empty`), []);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("a large basemap is listed with its chunk hashes", async () => {
  const deps = await makeDeps();
  try {
    const big = new Uint8Array(PACK_CHUNK_BYTES + 5).fill(7);
    deps.tools.basemapExtract = async (_source, output) => {
      await Deno.writeFile(output, big);
    };
    const summary = await runBuild(await testRequest(), deps, () => {});
    const pack = decode(
      deps.store.objects.get(objectKey(summary.pack!.path)),
      PackManifest.parse,
    );
    const basemap = pack.files.find((f) => f.id === "basemap")!;
    assertEquals(basemap.chunk, {
      bytes: PACK_CHUNK_BYTES,
      sha256: [
        await sha256Hex(big.subarray(0, PACK_CHUNK_BYTES)),
        await sha256Hex(big.subarray(PACK_CHUNK_BYTES)),
      ],
    });

    // The reuse path fetches the file to hash it when the pack has to be rebuilt.
    deps.store.objects.delete(objectKey(summary.pack!.path));
    const again = await runBuild(await testRequest(), deps, () => {});
    assertEquals(again.pack, summary.pack);
  } finally {
    await deps.cleanup();
  }
});
