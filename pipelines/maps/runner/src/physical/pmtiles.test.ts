import { assert, assertEquals, assertRejects } from "@std/assert";
import { decodePng, encodePng } from "./png.ts";
import {
  buildPmtiles,
  PmtilesReader,
  tileIdToZxy,
  zxyToTileId,
} from "./pmtiles.ts";

Deno.test("tile ids follow the Hilbert curve of the PMTiles spec", () => {
  assertEquals(zxyToTileId(0, 0, 0), 0);
  assertEquals(zxyToTileId(1, 0, 0), 1);
  assertEquals(zxyToTileId(1, 0, 1), 2);
  assertEquals(zxyToTileId(1, 1, 1), 3);
  assertEquals(zxyToTileId(1, 1, 0), 4);
  assertEquals(zxyToTileId(2, 0, 0), 5);
  // Each zoom starts after all tiles of the zooms above it: 1 + 4 + 16.
  assertEquals(zxyToTileId(3, 0, 0), 21);
});

Deno.test("tile ids convert back, at every zoom up to 14", () => {
  for (let z = 0; z <= 14; z++) {
    const n = 2 ** z;
    for (
      const [x, y] of [[0, 0], [n - 1, 0], [0, n - 1], [n - 1, n - 1], [
        n >> 1,
        n >> 2,
      ]]
    ) {
      const id = zxyToTileId(z, x!, y!);
      assertEquals(tileIdToZxy(id), { z, x: x!, y: y! });
    }
  }
  // Ids are unique and consecutive within a zoom.
  const ids = new Set<number>();
  for (let x = 0; x < 8; x++) {
    for (let y = 0; y < 8; y++) ids.add(zxyToTileId(3, x, y));
  }
  assertEquals(ids.size, 64);
  assertEquals(Math.max(...ids) - Math.min(...ids), 63);
});

const OPTIONS = {
  tileType: "png" as const,
  bounds: [7.4, 43.7, 7.5, 43.8] as const,
  metadata: { name: "test" },
};

Deno.test("an archive reads back: header, metadata and tiles", async () => {
  const tiles = [
    { z: 2, x: 1, y: 1, data: Uint8Array.of(1, 2, 3) },
    { z: 0, x: 0, y: 0, data: Uint8Array.of(9) },
    { z: 2, x: 3, y: 0, data: Uint8Array.of(4, 5) },
  ];
  const reader = await PmtilesReader.open(await buildPmtiles(tiles, OPTIONS));
  const header = await reader.header();
  assertEquals(header.minZoom, 0);
  assertEquals(header.maxZoom, 2);
  assertEquals(header.tileCount, 3);
  assertEquals(header.bounds, [7.4, 43.7, 7.5, 43.8]);
  assertEquals(header.metadata, { name: "test" });
  for (const t of tiles) {
    assertEquals(await reader.tile(t.z, t.x, t.y), t.data);
  }
  assertEquals(await reader.tile(2, 0, 0), null);
  assertEquals(await reader.tile(5, 1, 1), null);
});

Deno.test("equal tiles are stored once, in runs", async () => {
  const same = Uint8Array.of(7, 7, 7, 7);
  const tiles = [];
  for (let x = 0; x < 4; x++) tiles.push({ z: 2, x, y: 0, data: same });
  tiles.push({ z: 2, x: 0, y: 3, data: Uint8Array.of(1) });
  const archive = await buildPmtiles(tiles, OPTIONS);
  const reader = await PmtilesReader.open(archive);
  const header = await reader.header();
  assertEquals(header.tileCount, 5);
  assertEquals(header.contentCount, 2);
  for (const t of tiles) assertEquals(await reader.tile(2, t.x, t.y), t.data);
});

Deno.test("a large archive gets leaf directories and every tile is found", async () => {
  // Sparse tiles of random size and content: the root directory does not
  // compress into 16 KiB.
  let seed = 12345;
  const next = () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return seed >>> 0;
  };
  const tiles = new Map<
    string,
    { z: number; x: number; y: number; data: Uint8Array }
  >();
  while (tiles.size < 20_000) {
    const x = next() % 1024;
    const y = next() % 1024;
    const data = new Uint8Array(1 + (next() % 40));
    for (let i = 0; i < data.length; i++) data[i] = next() & 255;
    tiles.set(`${x}/${y}`, { z: 10, x, y, data });
  }
  const archive = await buildPmtiles([...tiles.values()], OPTIONS);
  const view = new DataView(archive.buffer);
  // There are leaf directories, and the root and the header fit in 16 KiB.
  assert(view.getBigUint64(8 + 5 * 8, true) > 0n);
  assert(
    Number(view.getBigUint64(8, true) + view.getBigUint64(16, true)) <= 16_384,
  );
  const reader = await PmtilesReader.open(archive);
  for (const t of [...tiles.values()].filter((_, i) => i % 97 === 0)) {
    assertEquals(await reader.tile(10, t.x, t.y), t.data);
  }
  let missing = 0;
  for (let i = 0; i < 50; i++) {
    const x = next() % 1024;
    const y = next() % 1024;
    if (!tiles.has(`${x}/${y}`)) {
      missing++;
      assertEquals(await reader.tile(10, x, y), null);
    }
  }
  assert(missing > 40);
});

Deno.test("duplicate tiles and empty archives are refused", async () => {
  const t = { z: 1, x: 0, y: 0, data: Uint8Array.of(1) };
  await assertRejects(() => buildPmtiles([t, t], OPTIONS), RangeError);
  await assertRejects(() => buildPmtiles([], OPTIONS), RangeError);
});

Deno.test("PNG tiles round-trip", async () => {
  const rgb = new Uint8Array(16 * 16 * 3);
  for (let i = 0; i < rgb.length; i++) rgb[i] = (i * 31 + (i >> 4)) & 255;
  const png = await encodePng(16, 16, rgb);
  assertEquals([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  const decoded = await decodePng(png);
  assertEquals([decoded.width, decoded.height], [16, 16]);
  assertEquals(decoded.rgb, rgb);
});
