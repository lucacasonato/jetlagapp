// A PMTiles v3 reader over bytes in memory. Directories and tiles are
// decompressed on demand with `fflate`, so lookups are synchronous. Spec:
// https://github.com/protomaps/PMTiles/blob/main/spec/v3/spec.md

import { gunzipSync } from "fflate";

const COMPRESSION_NONE = 1;
const COMPRESSION_GZIP = 2;
const MAX_DEPTH = 3;

export class PmtilesError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PmtilesError";
  }
}

type Entry = {
  tileId: number;
  offset: number;
  length: number;
  /** 0 marks an entry that points to a leaf directory. */
  runLength: number;
};

/** Position of a tile along the Hilbert curve, counting from zoom 0. */
export function zxyToTileId(z: number, x: number, y: number): number {
  if (z > 26) throw new RangeError("zoom above 26");
  const n = 2 ** z;
  if (x < 0 || y < 0 || x >= n || y >= n) {
    throw new RangeError("tile outside zoom");
  }
  let acc = 0;
  for (let t = 0; t < z; t++) acc += 4 ** t;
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

function readVarint(bytes: Uint8Array, pos: { i: number }): number {
  let value = 0;
  let scale = 1;
  for (;;) {
    const byte = bytes[pos.i++];
    if (byte === undefined) throw new PmtilesError("truncated directory");
    value += (byte & 0x7f) * scale;
    if (byte < 0x80) return value;
    scale *= 0x80;
  }
}

function parseDirectory(bytes: Uint8Array): Entry[] {
  const pos = { i: 0 };
  const count = readVarint(bytes, pos);
  const entries: Entry[] = [];
  let last = 0;
  for (let i = 0; i < count; i++) {
    last += readVarint(bytes, pos);
    entries.push({ tileId: last, offset: 0, length: 0, runLength: 0 });
  }
  for (const e of entries) e.runLength = readVarint(bytes, pos);
  for (const e of entries) e.length = readVarint(bytes, pos);
  entries.forEach((e, i) => {
    const v = readVarint(bytes, pos);
    e.offset = v === 0 && i > 0
      ? entries[i - 1]!.offset + entries[i - 1]!.length
      : v - 1;
  });
  return entries;
}

export class PmtilesArchive {
  readonly minZoom: number;
  readonly maxZoom: number;
  /** 1 mvt, 2 png, 3 jpeg, 4 webp, 5 avif. */
  readonly tileType: number;
  readonly #bytes: Uint8Array;
  readonly #internal: number;
  readonly #tiles: number;
  readonly #root: Entry[];
  readonly #leavesAt: number;
  readonly #dataAt: number;
  readonly #leaves = new Map<number, Entry[]>();

  constructor(bytes: Uint8Array) {
    if (
      bytes.length < 127 || bytes[7] !== 3 ||
      new TextDecoder().decode(bytes.subarray(0, 7)) !== "PMTiles"
    ) {
      throw new PmtilesError("not a PMTiles v3 archive");
    }
    this.#bytes = bytes;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    const u64 = (pos: number) =>
      view.getUint32(pos, true) + view.getUint32(pos + 4, true) * 2 ** 32;
    const rootAt = u64(8);
    const rootLength = u64(16);
    this.#leavesAt = u64(40);
    this.#dataAt = u64(56);
    this.#internal = bytes[97]!;
    this.#tiles = bytes[98]!;
    this.tileType = bytes[99]!;
    this.minZoom = bytes[100]!;
    this.maxZoom = bytes[101]!;
    if (rootAt + rootLength > bytes.length) {
      throw new PmtilesError("truncated archive");
    }
    this.#root = parseDirectory(
      this.#decompress(bytes.subarray(rootAt, rootAt + rootLength)),
    );
  }

  #decompress(data: Uint8Array, compression = this.#internal): Uint8Array {
    if (compression === COMPRESSION_NONE) return data;
    if (compression === COMPRESSION_GZIP) return gunzipSync(data);
    throw new PmtilesError(`unsupported compression ${compression}`);
  }

  /** The tile's bytes as stored, decompressed, or null when the archive has no such tile. */
  tile(z: number, x: number, y: number): Uint8Array | null {
    const id = zxyToTileId(z, x, y);
    let entries = this.#root;
    for (let depth = 0; depth < MAX_DEPTH; depth++) {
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
      if (found === undefined) return null;
      if (found.runLength === 0) {
        let leaf = this.#leaves.get(found.offset);
        if (leaf === undefined) {
          const start = this.#leavesAt + found.offset;
          if (start + found.length > this.#bytes.length) {
            throw new PmtilesError("truncated archive");
          }
          leaf = parseDirectory(
            this.#decompress(
              this.#bytes.subarray(start, start + found.length),
            ),
          );
          this.#leaves.set(found.offset, leaf);
        }
        entries = leaf;
        continue;
      }
      if (id >= found.tileId + found.runLength) return null;
      const start = this.#dataAt + found.offset;
      if (start + found.length > this.#bytes.length) {
        throw new PmtilesError("truncated archive");
      }
      return this.#decompress(
        this.#bytes.subarray(start, start + found.length),
        this.#tiles,
      );
    }
    return null;
  }
}
