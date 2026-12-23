// Small planar helpers for stop merging and shape simplification. Distances
// use the equirectangular approximation, which is within a fraction of a
// percent at the scales used here (150 m to a few km).

export type LonLat = readonly [lon: number, lat: number];

const R = 6_371_008.8;
const RAD = Math.PI / 180;

/** Distance in metres between two points given in degrees. */
export function distanceM(
  lon1: number,
  lat1: number,
  lon2: number,
  lat2: number,
): number {
  const x = (lon2 - lon1) * RAD * Math.cos(((lat1 + lat2) / 2) * RAD);
  const y = (lat2 - lat1) * RAD;
  return R * Math.hypot(x, y);
}

/** Buckets points in cells of about `cellM` metres so that neighbours are cheap to find. */
export class PointGrid {
  readonly #cells = new Map<string, number[]>();
  readonly #dLat: number;
  readonly #dLon: number;
  readonly #lons: readonly number[];
  readonly #lats: readonly number[];

  constructor(
    lons: readonly number[],
    lats: readonly number[],
    cellM: number,
  ) {
    this.#lons = lons;
    this.#lats = lats;
    this.#dLat = cellM / R / RAD;
    // One cell width for the whole map, taken at its mean latitude.
    const mean = lats.length === 0
      ? 0
      : lats.reduce((a, b) => a + b, 0) / lats.length;
    this.#dLon = this.#dLat / Math.max(0.05, Math.cos(mean * RAD));
    for (let i = 0; i < lons.length; i++) {
      const key = this.#key(lons[i]!, lats[i]!);
      const cell = this.#cells.get(key);
      if (cell) cell.push(i);
      else this.#cells.set(key, [i]);
    }
  }

  #key(lon: number, lat: number): string {
    return `${Math.floor(lon / this.#dLon)},${Math.floor(lat / this.#dLat)}`;
  }

  /** Indexes within `radiusM` of the point, in ascending order. */
  near(lon: number, lat: number, radiusM: number): number[] {
    const cx = Math.floor(lon / this.#dLon);
    const cy = Math.floor(lat / this.#dLat);
    const reach = Math.max(1, Math.ceil(radiusM / R / RAD / this.#dLat));
    const out: number[] = [];
    for (let x = cx - reach; x <= cx + reach; x++) {
      for (let y = cy - reach; y <= cy + reach; y++) {
        for (const i of this.#cells.get(`${x},${y}`) ?? []) {
          if (distanceM(lon, lat, this.#lons[i]!, this.#lats[i]!) <= radiusM) {
            out.push(i);
          }
        }
      }
    }
    return out.sort((a, b) => a - b);
  }
}

/** Douglas-Peucker in metres. Keeps the first and last point. */
export function simplify(
  points: readonly LonLat[],
  toleranceM: number,
): LonLat[] {
  if (points.length <= 2) return [...points];
  const lat0 = points[0]![1];
  const kx = R * RAD * Math.cos(lat0 * RAD);
  const ky = R * RAD;
  const xs = points.map((p) => p[0] * kx);
  const ys = points.map((p) => p[1] * ky);
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [a, b] = stack.pop()!;
    let worst = -1;
    let worstD = toleranceM;
    const dx = xs[b]! - xs[a]!;
    const dy = ys[b]! - ys[a]!;
    const len2 = dx * dx + dy * dy;
    for (let i = a + 1; i < b; i++) {
      let t = len2 === 0
        ? 0
        : ((xs[i]! - xs[a]!) * dx + (ys[i]! - ys[a]!) * dy) / len2;
      t = Math.max(0, Math.min(1, t));
      const d = Math.hypot(
        xs[i]! - (xs[a]! + t * dx),
        ys[i]! - (ys[a]! + t * dy),
      );
      if (d > worstD) {
        worstD = d;
        worst = i;
      }
    }
    if (worst !== -1) {
      keep[worst] = 1;
      stack.push([a, worst], [worst, b]);
    }
  }
  return points.filter((_, i) => keep[i] === 1);
}

/** Z-order key of a point inside a bbox, 16 bits per axis. Keeps stations spatially coherent. */
export function mortonKey(
  lon: number,
  lat: number,
  bbox: readonly [number, number, number, number],
): number {
  const norm = (v: number, lo: number, hi: number) =>
    Math.min(
      0xffff,
      Math.max(0, Math.floor(((v - lo) / (hi - lo || 1)) * 0xffff)),
    );
  const x = norm(lon, bbox[0], bbox[2]);
  const y = norm(lat, bbox[1], bbox[3]);
  let key = 0;
  for (let bit = 0; bit < 16; bit++) {
    key += ((x >> bit) & 1) * 2 ** (2 * bit) +
      ((y >> bit) & 1) * 2 ** (2 * bit + 1);
  }
  return key;
}

export function inBBox(
  lon: number,
  lat: number,
  bbox: readonly [number, number, number, number],
): boolean {
  return lon >= bbox[0] && lon <= bbox[2] && lat >= bbox[1] && lat <= bbox[3];
}

/**
 * Cuts a path to the part near the bbox: from the point before the first one
 * inside to the point after the last one inside. A path that never enters is
 * empty.
 */
export function trimToBBox(
  points: readonly LonLat[],
  bbox: readonly [number, number, number, number],
): LonLat[] {
  let first = -1;
  let last = -1;
  for (let i = 0; i < points.length; i++) {
    if (inBBox(points[i]![0], points[i]![1], bbox)) {
      if (first === -1) first = i;
      last = i;
    }
  }
  if (first === -1) return [];
  return points.slice(Math.max(0, first - 1), last + 2);
}
