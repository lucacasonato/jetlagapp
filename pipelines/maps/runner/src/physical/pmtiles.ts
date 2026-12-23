// PMTiles v3 writer (and a small reader for tests). Tiles are written in tile
// id order, so the archive is clustered; equal tiles are stored once.
// Spec: https://github.com/protomaps/PMTiles/blob/main/spec/v3/spec.md
import { sha256Hex } from "@jetlag/geo/format";

export const PMTILES_HEADER_BYTES = 127;
const ROOT_LIMIT = 16_384;

const COMPRESSION_NONE = 1;
const COMPRESSION_GZIP = 2;

export type TileType = "mvt" | "png";
const TILE_TYPES: Record<TileType, number> = { mvt: 1, png: 2 };

export interface Tile {
  z: number;
  x: number;
  y: number;
  data: Uint8Array;
}

export interface PmtilesOptions {
  tileType: TileType;
  /** `[minLon, minLat, maxLon, maxLat]` in degrees. */
  bounds: readonly [number, number, number, number];
  metadata: Record<string, unknown>;
}

/** Position of a tile along the Hilbert curve, counting from zoom 0. */
export function zxyToTileId(z: number, x: number, y: number): number {
  if (z > 26) throw new RangeError("zoom above 26");
  let acc = 0;
  for (let t = 0; t < z; t++) acc += 4 ** t;
  const n = 2 ** z;
  if (x < 0 || y < 0 || x >= n || y >= n) {
    throw new RangeError("tile outside zoom");
  }
  let d = 0;
  let tx = x;
  let ty = y;
  for (let s = n / 2; s >= 1; s /= 2) {
    const rx = (tx & s) > 0 ? 1 : 0;
    const ry = (ty & s) > 0 ? 1 : 0;
    d += s * s * ((3 * rx) ^ ry);
    if (ry === 0) {
      if (rx === 1) {
        tx = s - 1 - tx;
        ty = s - 1 - ty;
      }
      [tx, ty] = [ty, tx];
    }
  }
  return acc + d;
}

/** Inverse of `zxyToTileId`. */
export function tileIdToZxy(id: number): { z: number; x: number; y: number } {
  let acc = 0;
  for (let z = 0; z < 27; z++) {
    const count = 4 ** z;
    if (acc + count > id) {
      const n = 2 ** z;
      let t = id - acc;
      let x = 0;
      let y = 0;
      for (let s = 1; s < n; s *= 2) {
        const rx = 1 & Math.floor(t / 2);
        const ry = 1 & (t ^ rx);
        if (ry === 0) {
          if (rx === 1) {
            x = s - 1 - x;
            y = s - 1 - y;
          }
          [x, y] = [y, x];
        }
        x += s * rx;
        y += s * ry;
        t = Math.floor(t / 4);
      }
      return { z, x, y };
    }
    acc += count;
  }
  throw new RangeError("tile id too large");
}

function varint(out: number[], value: number): void {
  let v = value;
  while (v >= 0x80) {
    out.push((v % 0x80) | 0x80);
    v = Math.floor(v / 0x80);
  }
  out.push(v);
}

interface Entry {
  tileId: number;
  offset: number;
  length: number;
  /** 0 marks an entry that points to a leaf directory. */
  runLength: number;
}

function serializeDirectory(entries: readonly Entry[]): Uint8Array {
  const out: number[] = [];
  varint(out, entries.length);
  let last = 0;
  for (const e of entries) {
    varint(out, e.tileId - last);
    last = e.tileId;
  }
  for (const e of entries) varint(out, e.runLength);
  for (const e of entries) varint(out, e.length);
  entries.forEach((e, i) => {
    const prev = entries[i - 1];
    varint(
      out,
      i > 0 && e.offset === prev!.offset + prev!.length ? 0 : e.offset + 1,
    );
  });
  return Uint8Array.from(out);
}

async function gzip(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(
    new CompressionStream("gzip"),
  );
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(
    new DecompressionStream("gzip"),
  );
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

const e7 = (deg: number) => Math.round(deg * 1e7);

/** Builds a whole archive in memory. Throws on duplicate tiles. */
export async function buildPmtiles(
  tiles: readonly Tile[],
  options: PmtilesOptions,
): Promise<Uint8Array> {
  if (tiles.length === 0) throw new RangeError("no tiles");
  const sorted = tiles.map((t) => ({ ...t, id: zxyToTileId(t.z, t.x, t.y) }))
    .sort((a, b) => a.id - b.id);
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i]!.id === sorted[i - 1]!.id) {
      throw new RangeError("duplicate tile");
    }
  }

  // Tile data in id order, equal contents stored once.
  const chunks: Uint8Array[] = [];
  const seen = new Map<string, { offset: number; length: number }>();
  let dataLength = 0;
  const entries: Entry[] = [];
  for (const tile of sorted) {
    const key = await sha256Hex(tile.data);
    let at = seen.get(key);
    if (!at) {
      at = { offset: dataLength, length: tile.data.length };
      seen.set(key, at);
      chunks.push(tile.data);
      dataLength += tile.data.length;
    }
    const last = entries[entries.length - 1];
    if (
      last && last.tileId + last.runLength === tile.id &&
      last.offset === at.offset
    ) {
      last.runLength++;
    } else {
      entries.push({
        tileId: tile.id,
        offset: at.offset,
        length: at.length,
        runLength: 1,
      });
    }
  }

  // The root directory and the header have to fit in the first 16 KiB.
  let root = await gzip(serializeDirectory(entries));
  let leaves = new Uint8Array(0);
  if (root.length > ROOT_LIMIT - PMTILES_HEADER_BYTES) {
    for (let size = 4096;; size = Math.ceil(size * 1.5)) {
      const parts: Uint8Array[] = [];
      const rootEntries: Entry[] = [];
      let offset = 0;
      for (let i = 0; i < entries.length; i += size) {
        const leaf = await gzip(serializeDirectory(entries.slice(i, i + size)));
        rootEntries.push({
          tileId: entries[i]!.tileId,
          offset,
          length: leaf.length,
          runLength: 0,
        });
        parts.push(leaf);
        offset += leaf.length;
      }
      root = await gzip(serializeDirectory(rootEntries));
      leaves = new Uint8Array(offset);
      let at = 0;
      for (const part of parts) {
        leaves.set(part, at);
        at += part.length;
      }
      if (root.length <= ROOT_LIMIT - PMTILES_HEADER_BYTES) break;
    }
  }

  const metadata = await gzip(
    new TextEncoder().encode(JSON.stringify(options.metadata)),
  );
  const zooms = sorted.map((t) => t.z);
  const minZoom = Math.min(...zooms);
  const maxZoom = Math.max(...zooms);
  const [minLon, minLat, maxLon, maxLat] = options.bounds;

  const rootOffset = PMTILES_HEADER_BYTES;
  const metadataOffset = rootOffset + root.length;
  const leavesOffset = metadataOffset + metadata.length;
  const dataOffset = leavesOffset + leaves.length;
  const out = new Uint8Array(dataOffset + dataLength);
  const view = new DataView(out.buffer);
  out.set(new TextEncoder().encode("PMTiles"), 0);
  out[7] = 3;
  const u64 = [
    rootOffset,
    root.length,
    metadataOffset,
    metadata.length,
    leavesOffset,
    leaves.length,
    dataOffset,
    dataLength,
    sorted.length,
    entries.length,
    seen.size,
  ];
  u64.forEach((v, i) => view.setBigUint64(8 + i * 8, BigInt(v), true));
  out[96] = 1; // clustered
  out[97] = COMPRESSION_GZIP;
  out[98] = COMPRESSION_NONE;
  out[99] = TILE_TYPES[options.tileType];
  out[100] = minZoom;
  out[101] = maxZoom;
  view.setInt32(102, e7(minLon), true);
  view.setInt32(106, e7(minLat), true);
  view.setInt32(110, e7(maxLon), true);
  view.setInt32(114, e7(maxLat), true);
  out[118] = maxZoom;
  view.setInt32(119, e7((minLon + maxLon) / 2), true);
  view.setInt32(123, e7((minLat + maxLat) / 2), true);
  out.set(root, rootOffset);
  out.set(metadata, metadataOffset);
  out.set(leaves, leavesOffset);
  let at = dataOffset;
  for (const data of chunks) {
    out.set(data, at);
    at += data.length;
  }
  return out;
}

export interface PmtilesHeader {
  minZoom: number;
  maxZoom: number;
  tileType: number;
  tileCount: number;
  contentCount: number;
  bounds: readonly [number, number, number, number];
  metadata: Record<string, unknown>;
}

function readVarint(bytes: Uint8Array, at: { i: number }): number {
  let value = 0;
  let scale = 1;
  for (;;) {
    const byte = bytes[at.i++]!;
    value += (byte & 0x7f) * scale;
    if (byte < 0x80) return value;
    scale *= 0x80;
  }
}

function parseDirectory(bytes: Uint8Array): Entry[] {
  const at = { i: 0 };
  const count = readVarint(bytes, at);
  const entries: Entry[] = [];
  let last = 0;
  for (let i = 0; i < count; i++) {
    last += readVarint(bytes, at);
    entries.push({ tileId: last, offset: 0, length: 0, runLength: 0 });
  }
  for (const e of entries) e.runLength = readVarint(bytes, at);
  for (const e of entries) e.length = readVarint(bytes, at);
  entries.forEach((e, i) => {
    const v = readVarint(bytes, at);
    e.offset = v === 0 && i > 0
      ? entries[i - 1]!.offset + entries[i - 1]!.length
      : v - 1;
  });
  return entries;
}

/** Reads an archive built by `buildPmtiles` (or any v3 archive with gzip directories). */
export class PmtilesReader {
  readonly #bytes: Uint8Array;
  readonly #view: DataView;
  readonly #root: Entry[];
  readonly #u64: number[];

  private constructor(bytes: Uint8Array, root: Entry[]) {
    this.#bytes = bytes;
    this.#view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    this.#root = root;
    this.#u64 = Array.from(
      { length: 11 },
      (_, i) => Number(this.#view.getBigUint64(8 + i * 8, true)),
    );
  }

  static async open(bytes: Uint8Array): Promise<PmtilesReader> {
    const magic = new TextDecoder().decode(bytes.subarray(0, 7));
    if (magic !== "PMTiles" || bytes[7] !== 3) {
      throw new Error("not a PMTiles v3 archive");
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    const offset = Number(view.getBigUint64(8, true));
    const length = Number(view.getBigUint64(16, true));
    const root = parseDirectory(
      await gunzip(bytes.subarray(offset, offset + length)),
    );
    return new PmtilesReader(bytes, root);
  }

  async header(): Promise<PmtilesHeader> {
    const v = this.#view;
    const [metadataOffset, metadataLength] = [this.#u64[2]!, this.#u64[3]!];
    const metadata = JSON.parse(
      new TextDecoder().decode(
        await gunzip(
          this.#bytes.subarray(metadataOffset, metadataOffset + metadataLength),
        ),
      ),
    ) as Record<string, unknown>;
    return {
      minZoom: this.#bytes[100]!,
      maxZoom: this.#bytes[101]!,
      tileType: this.#bytes[99]!,
      tileCount: this.#u64[8]!,
      contentCount: this.#u64[10]!,
      bounds: [
        v.getInt32(102, true) / 1e7,
        v.getInt32(106, true) / 1e7,
        v.getInt32(110, true) / 1e7,
        v.getInt32(114, true) / 1e7,
      ],
      metadata,
    };
  }

  /** The tile's bytes, or null when the archive has no such tile. */
  async tile(z: number, x: number, y: number): Promise<Uint8Array | null> {
    const id = zxyToTileId(z, x, y);
    let entries = this.#root;
    for (let depth = 0; depth < 3; depth++) {
      let lo = 0;
      let hi = entries.length - 1;
      let found: Entry | undefined;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (entries[mid]!.tileId <= id) {
          found = entries[mid];
          lo = mid + 1;
        } else hi = mid - 1;
      }
      if (!found) return null;
      if (found.runLength === 0) {
        const start = this.#u64[4]! + found.offset;
        entries = parseDirectory(
          await gunzip(this.#bytes.subarray(start, start + found.length)),
        );
        continue;
      }
      if (id >= found.tileId + found.runLength) return null;
      const start = this.#u64[6]! + found.offset;
      return this.#bytes.subarray(start, start + found.length);
    }
    return null;
  }
}
