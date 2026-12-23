// Elevation of the feature index (02 §2.5, §4.2.2): the DEM at its canonical
// zoom, read the way the answer engine reads it (bilinear between the four
// pixel centres around a point), and the extremes of abs(elevation) over a
// disk. The extremes are taken over every pixel centre of the cells that the
// disk touches, so they bound the interpolated surface: min is never too
// high and max is never too low, which keeps elimination on the safe side.
import { DEM_CANONICAL_ZOOM } from "../physical/constants.ts";
import { decodeTerrarium, TILE_SIZE } from "../physical/dem.ts";
import { decodePng } from "../physical/png.ts";
import { PmtilesReader } from "../physical/pmtiles.ts";

const Z = DEM_CANONICAL_ZOOM;
const WORLD_PX = 2 ** Z * TILE_SIZE;
const EARTH_A = 6_378_137;
/** Web Mercator pixels are at most this much larger than the ground (WGS84 vs the sphere), plus slack. */
const RADIUS_SLACK = 1.01;
/** A cell is at most this far (in pixels) from its pixel centres. */
const CELL_SLACK_PX = Math.SQRT2;
/** Decoded tiles kept in memory. Stations are in spatial order, so few are needed. */
const CACHE_TILES = 48;

export interface DiskExtremes {
  /** Elevation at the centre, bilinear, metres. */
  center: number;
  /** Per radius: min and max of abs(elevation), metres. */
  minAbs: number[];
  maxAbs: number[];
}

/** Position in pixel-centre coordinates of the canonical zoom (an integer is a pixel centre). */
function pixelOf(lon: number, lat: number): [number, number] {
  const rad = lat * Math.PI / 180;
  const fx = ((lon + 180) / 360) * WORLD_PX - 0.5;
  const fy = ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) *
      WORLD_PX - 0.5;
  return [fx, fy];
}

export class DemSampler {
  readonly #reader: PmtilesReader;
  readonly #cache = new Map<string, Float32Array | null>();

  private constructor(reader: PmtilesReader) {
    this.#reader = reader;
  }

  static async open(archive: Uint8Array): Promise<DemSampler> {
    return new DemSampler(await PmtilesReader.open(archive));
  }

  async #tile(x: number, y: number): Promise<Float32Array | null> {
    const key = `${x}/${y}`;
    const hit = this.#cache.get(key);
    if (hit !== undefined) {
      // Most recently used last.
      this.#cache.delete(key);
      this.#cache.set(key, hit);
      return hit;
    }
    const png = await this.#reader.tile(Z, x, y);
    let metres: Float32Array | null = null;
    if (png) {
      const { rgb } = await decodePng(png);
      metres = new Float32Array(TILE_SIZE * TILE_SIZE);
      for (let i = 0; i < metres.length; i++) {
        metres[i] = decodeTerrarium(
          rgb[3 * i]!,
          rgb[3 * i + 1]!,
          rgb[3 * i + 2]!,
        );
      }
    }
    this.#cache.set(key, metres);
    if (this.#cache.size > CACHE_TILES) {
      this.#cache.delete(this.#cache.keys().next().value!);
    }
    return metres;
  }

  /** Loads the tiles that cover the pixel box and returns a lookup (NaN where there is no tile). */
  async #window(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
  ): Promise<(px: number, py: number) => number> {
    const tiles = new Map<number, Float32Array | null>();
    const tx0 = Math.floor(x0 / TILE_SIZE);
    const tx1 = Math.floor(x1 / TILE_SIZE);
    const ty0 = Math.floor(y0 / TILE_SIZE);
    const ty1 = Math.floor(y1 / TILE_SIZE);
    const stride = 2 ** Z;
    for (let ty = ty0; ty <= ty1; ty++) {
      for (let tx = tx0; tx <= tx1; tx++) {
        tiles.set(ty * stride + tx, await this.#tile(tx, ty));
      }
    }
    return (px, py) => {
      const tx = Math.floor(px / TILE_SIZE);
      const ty = Math.floor(py / TILE_SIZE);
      const tile = tiles.get(ty * stride + tx);
      if (!tile) return NaN;
      return tile[(py - ty * TILE_SIZE) * TILE_SIZE + (px - tx * TILE_SIZE)]!;
    };
  }

  /** Elevation in metres at a position, bilinear (the answer engine's rule). NaN without data. */
  async elevationAt(lon: number, lat: number): Promise<number> {
    const [fx, fy] = pixelOf(lon, lat);
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const at = await this.#window(x0, y0, x0 + 1, y0 + 1);
    const tx = fx - x0;
    const ty = fy - y0;
    return (at(x0, y0) * (1 - tx) + at(x0 + 1, y0) * tx) * (1 - ty) +
      (at(x0, y0 + 1) * (1 - tx) + at(x0 + 1, y0 + 1) * tx) * ty;
  }

  /**
   * The centre elevation and, for each radius (metres, ascending or not), the
   * min and max of abs(elevation) over the pixel centres of the cells that
   * the disk touches. When the values change sign the minimum is 0.
   */
  async disk(
    lon: number,
    lat: number,
    radiiM: readonly number[],
  ): Promise<DiskExtremes> {
    const center = await this.elevationAt(lon, lat);
    const [fx, fy] = pixelOf(lon, lat);
    // Pixels per ground metre at this latitude.
    const perM = WORLD_PX /
      (2 * Math.PI * EARTH_A * Math.cos(lat * Math.PI / 180)) *
      RADIUS_SLACK;
    const reach = radiiM.map((r) => r * perM + CELL_SLACK_PX);
    const widest = Math.max(...reach);
    const at = await this.#window(
      Math.floor(fx - widest),
      Math.floor(fy - widest),
      Math.ceil(fx + widest),
      Math.ceil(fy + widest),
    );
    const lo = radiiM.map(() => Infinity);
    const hi = radiiM.map(() => -Infinity);
    const reachSq = reach.map((r) => r * r);
    const widestSq = widest * widest;
    for (let py = Math.floor(fy - widest); py <= Math.ceil(fy + widest); py++) {
      for (
        let px = Math.floor(fx - widest);
        px <= Math.ceil(fx + widest);
        px++
      ) {
        const d2 = (px - fx) ** 2 + (py - fy) ** 2;
        if (d2 > widestSq) continue;
        const v = at(px, py);
        if (Number.isNaN(v)) continue;
        for (let k = 0; k < reachSq.length; k++) {
          if (d2 > reachSq[k]!) continue;
          if (v < lo[k]!) lo[k] = v;
          if (v > hi[k]!) hi[k] = v;
        }
      }
    }
    const c = Number.isNaN(center) ? 0 : center;
    return {
      center: c,
      minAbs: lo.map((v, k) =>
        v === Infinity
          ? Math.abs(c)
          : v <= 0 && hi[k]! >= 0
          ? 0
          : Math.min(Math.abs(v), Math.abs(hi[k]!))
      ),
      maxAbs: hi.map((v, k) =>
        v === -Infinity ? Math.abs(c) : Math.max(Math.abs(v), Math.abs(lo[k]!))
      ),
    };
  }
}
