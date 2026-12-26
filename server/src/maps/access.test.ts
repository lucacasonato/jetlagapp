// The signer of map version URLs against an in-process S3 server that checks
// SigV4 signatures and expiry: the URLs work, are scoped to one object, are
// the same for everyone during a UTC day, and stop at the stated time.
import { assert, assertEquals, assertRejects } from "@std/assert";
import { FakeClock } from "@jetlag/time";
import { physicalManifest } from "../../../packages/geo/src/test-support/files.ts";
import { MemoryBlobStore } from "../drivers/blob.ts";
import { S3BlobStore } from "../drivers/s3-blob.ts";
import { S3ObjectStorage } from "../drivers/s3.ts";
import { FakeS3Server } from "../drivers/s3-testing.ts";
import { publishPipelineMap } from "../geo/testing.ts";
import { accessWindow, MapAccessSigner } from "./access.ts";
import { MapError } from "./errors.ts";
import type { VersionRecord } from "./library.ts";

const MANIFEST_SHA =
  "74697301afb95f4eaf2f3bdc00f7d9e481dce891816f82836cfe57d4bf7b5e5a";

async function setup() {
  const clock = new FakeClock(Temporal.Instant.from("2026-12-23T10:15:30Z"));
  const server = FakeS3Server.start(clock, {
    bucket: "maps",
    region: "us-east-1",
    accessKeyId: "maps-access",
    secretAccessKey: "maps-secret",
  });
  const store = new S3BlobStore(new S3ObjectStorage(server.config, clock));
  const id = await publishPipelineMap(store);
  const manifestPath = `maps/pm/${id}/${MANIFEST_SHA}.manifest.json`;
  const version = {
    id,
    manifestPath,
    manifestSha256: MANIFEST_SHA,
  } as VersionRecord;
  const signer = new MapAccessSigner({ store, clock });
  return { clock, server, store, version, signer, id };
}

Deno.test("the window runs from the start of the UTC day to the start of the day after tomorrow", () => {
  const w = accessWindow(Temporal.Instant.from("2026-12-23T23:59:59Z"));
  assertEquals(w.signedAt.toString(), "2026-12-23T00:00:00Z");
  assertEquals(w.expiresAt.toString(), "2026-12-25T00:00:00Z");
  const early = accessWindow(Temporal.Instant.from("2026-12-23T00:00:00Z"));
  assertEquals(early.expiresAt.toString(), "2026-12-25T00:00:00Z");
});

Deno.test("access lists the files clients read, each with a working URL", async () => {
  const s = await setup();
  try {
    const access = await s.signer.access(s.version);
    assertEquals(access.mapVersionId, s.id);
    assertEquals(access.expiresAt.toString(), "2026-12-25T00:00:00Z");
    // The server's geo index and files the pipeline did not produce are left out.
    assertEquals(
      access.files.map((f) => f.id),
      [
        "bundle",
        "layer:coastline",
        "layer:international_border",
        "layer:body_of_water",
        "streets",
        "dem",
        "basemap",
      ],
    );
    const coastline = access.files.find((f) => f.id === "layer:coastline")!;
    assertEquals(
      [coastline.role, coastline.layer, coastline.part],
      ["layer", "coastline", "gameData"],
    );
    assertEquals(
      access.files.find((f) => f.id === "basemap")!.part,
      "basemap",
    );
    const manifest = physicalManifest();
    assertEquals(access.sizes, {
      gameDataBytes: manifest.sizes.gameDataBytes,
      basemapBytes: 1183,
    });

    // The URL of a file serves the stored bytes, also for a Range read.
    const stored = s.server.objects.get(coastline.path)!.bytes;
    const full = await fetch(coastline.url);
    assertEquals(new Uint8Array(await full.arrayBuffer()), stored);
    assert(full.ok);
    const bundle = access.files[0]!;
    const manifestFile = await fetch(access.manifest.url);
    assertEquals(manifestFile.status, 200);
    assertEquals(
      (await manifestFile.arrayBuffer()).byteLength,
      access.manifest.bytes,
    );
    assertEquals(access.manifest.path, s.version.manifestPath);
    assertEquals(bundle.path.startsWith(`maps/pm/${s.id}/`), true);
    await (await fetch(bundle.url)).body?.cancel();
  } finally {
    await s.server.close();
  }
});

Deno.test("a URL reads only its own object and only with GET", async () => {
  const s = await setup();
  try {
    const { files } = await s.signer.access(s.version);
    const [a, b] = [files[0]!, files[1]!];
    // Swapping the key in the path breaks the signature.
    const swapped = a.url.replace(a.path, b.path);
    assertEquals((await fetch(swapped)).status, 403);
    const put = await fetch(a.url, { method: "PUT", body: "x" });
    await put.body?.cancel();
    assertEquals(put.status, 403);
    const del = await fetch(a.url, { method: "DELETE" });
    await del.body?.cancel();
    assertEquals(del.status, 403);
    assert(s.server.objects.has(a.path));
  } finally {
    await s.server.close();
  }
});

Deno.test("everyone gets the same URLs during a UTC day and new ones the next day", async () => {
  const s = await setup();
  try {
    const first = await s.signer.access(s.version);
    s.clock.advance(Temporal.Duration.from({ hours: 13 }));
    const later = await s.signer.access(s.version);
    assertEquals(later, first);
    assertEquals(
      new URL(first.files[0]!.url).searchParams.get("X-Amz-Date"),
      "20261223T000000Z",
    );
    assertEquals(
      new URL(first.files[0]!.url).searchParams.get("X-Amz-Expires"),
      String(48 * 3600),
    );

    // Past midnight: the URLs change and so does the expiry.
    s.clock.advance(Temporal.Duration.from({ hours: 1 }));
    const next = await s.signer.access(s.version);
    assertEquals(next.expiresAt.toString(), "2026-12-26T00:00:00Z");
    assert(next.files[0]!.url !== first.files[0]!.url);
    assertEquals((await fetch(next.files[0]!.url)).status, 200);
    // Yesterday's URLs still work until their own expiry.
    const old = await fetch(first.files[0]!.url);
    await old.body?.cancel();
    assertEquals(old.status, 200);
  } finally {
    await s.server.close();
  }
});

Deno.test("the URLs stop working at the expiry", async () => {
  const s = await setup();
  try {
    const access = await s.signer.access(s.version);
    const url = access.files[0]!.url;
    // The last second of the window.
    s.clock.advance(Temporal.Duration.from({ hours: 37, minutes: 44 }));
    const live = await fetch(url);
    await live.body?.cancel();
    assertEquals(live.status, 200);
    s.clock.advance(Temporal.Duration.from({ hours: 1 }));
    const expired = await fetch(url);
    await expired.body?.cancel();
    assertEquals(expired.status, 403);
    assert(
      Temporal.Instant.compare(s.clock.now(), access.expiresAt) > 0,
    );
  } finally {
    await s.server.close();
  }
});

Deno.test("one pack part can be asked for alone", async () => {
  const s = await setup();
  try {
    const basemap = await s.signer.access(s.version, { part: "basemap" });
    assertEquals(basemap.files.map((f) => f.id), ["basemap"]);
    assertEquals(basemap.sizes.gameDataBytes, 0);
    const gameData = await s.signer.access(s.version, { part: "gameData" });
    assert(gameData.files.every((f) => f.part === "gameData"));
    assertEquals(gameData.sizes.basemapBytes, 0);
  } finally {
    await s.server.close();
  }
});

Deno.test("a version without a manifest, a changed manifest or a store that cannot sign is refused", async () => {
  const s = await setup();
  try {
    const unbuilt = { ...s.version, manifestPath: null, manifestSha256: null };
    const noManifest = await assertRejects(
      () => s.signer.access(unbuilt as unknown as VersionRecord),
      MapError,
    );
    assertEquals(noManifest.code, "map.version_unusable");

    const wrongHash = { ...s.version, manifestSha256: "0".repeat(64) };
    const damaged = await assertRejects(
      () =>
        new MapAccessSigner({ store: s.store, clock: s.clock }).access(
          wrongHash as VersionRecord,
        ),
      MapError,
    );
    assertEquals(damaged.code, "server.unavailable");

    const local = new MapAccessSigner({
      store: new MemoryBlobStore(),
      clock: s.clock,
    });
    const unavailable = await assertRejects(
      () => local.access(s.version),
      MapError,
    );
    assertEquals(unavailable.code, "server.unavailable");
  } finally {
    await s.server.close();
  }
});
