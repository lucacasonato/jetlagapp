// A build's region from our OSM mirror's manifest (02 §2.2.1), and the
// Geofabrik fallback while the bucket has no mirror.
import { assertEquals, assertRejects } from "@std/assert";
import { mirrorKeys, type PiecesManifest } from "@jetlag/maps-protocol";
import { MemoryBlobStore } from "../drivers/blob.ts";
import {
  MIRROR_NAME,
  MirrorNotReady,
  MirrorRegionFinder,
  type RegionSource,
} from "./mirror-regions.ts";

const MONACO: [number, number][][] = [[
  [7.409, 43.724],
  [7.44, 43.724],
  [7.44, 43.752],
  [7.409, 43.752],
]];

const piece = (
  id: string,
  bbox: [number, number, number, number],
  bytes: number,
) => ({
  id,
  bbox,
  key: mirrorKeys.piece(5224, id),
  bytes,
  sha256: "0".repeat(64),
});

async function withMirror(store: MemoryBlobStore): Promise<void> {
  const manifest: PiecesManifest = {
    format: 1,
    sequence: 5224,
    timestamp: "2027-01-01T00:00:00Z",
    createdAt: "2027-01-01T03:00:00Z",
    filterSha256: "1".repeat(64),
    completeRelations: ["multipolygon", "boundary"],
    pieces: [
      // Around Monaco, and one far away.
      piece("8/133/93", [7.03125, 43.0689, 8.4375, 44.0875], 40_000_000),
      piece("8/132/93", [5.625, 43.0689, 7.03125, 44.0875], 30_000_000),
      piece("6/56/25", [135, 31.9521, 140.625, 36.5978], 90_000_000),
    ],
  };
  const bytes = new TextEncoder().encode(JSON.stringify(manifest));
  await store.put(`maps/${mirrorKeys.manifest(5224)}`, bytes);
  await store.put(
    `maps/${mirrorKeys.current}`,
    new TextEncoder().encode(JSON.stringify({
      format: 1,
      sequence: 5224,
      timestamp: "2027-01-01T00:00:00Z",
      updatedAt: "2027-01-01T03:10:00Z",
      filtered: { key: mirrorKeys.filtered(5224), bytes: 1 },
      manifest: { key: mirrorKeys.manifest(5224), bytes: bytes.byteLength },
      pieceCount: 3,
      piecesBytes: 160_000_000,
    })),
  );
}

Deno.test("the mirror's region is the planet, sized by the pieces the frame touches", async () => {
  const store = new MemoryBlobStore();
  await withMirror(store);
  const finder = new MirrorRegionFinder({ store });
  // The 50 km frame reaches into the tile to the west.
  assertEquals(await finder.regionFor(MONACO), {
    path: "planet",
    name: MIRROR_NAME,
    bytes: 70_000_000,
  });
  // Mid-Pacific: no pieces.
  assertEquals(
    await finder.regionFor([[[-150, -10], [-149, -10], [-149, -9]]]),
    undefined,
  );
});

Deno.test("without a mirror: the fallback when set, else an error", async () => {
  const store = new MemoryBlobStore();
  const asked: number[] = [];
  const fallback: RegionSource = {
    regionFor: (border) => {
      asked.push(border.length);
      return Promise.resolve({ path: "europe/monaco", name: "Monaco" });
    },
  };
  let now = Temporal.Instant.from("2027-01-01T00:00:00Z");
  const finder = new MirrorRegionFinder({ store, fallback, now: () => now });
  assertEquals((await finder.regionFor(MONACO))?.path, "europe/monaco");
  await assertRejects(
    () => new MirrorRegionFinder({ store }).regionFor(MONACO),
    MirrorNotReady,
  );
  // Once the mirror is there (and the held answer is old), it wins.
  await withMirror(store);
  now = now.add({ minutes: 11 });
  assertEquals((await finder.regionFor(MONACO))?.path, "planet");
  assertEquals(asked, [1]);
});
