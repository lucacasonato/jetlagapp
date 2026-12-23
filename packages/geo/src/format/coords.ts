import { COORD_SCALE } from "./keys.ts";

/** A point in 1e-6 degrees. */
export type PointE6 = readonly [lonE6: number, latE6: number];

export function degToE6(deg: number): number {
  return Math.round(deg * COORD_SCALE);
}

export function e6ToDeg(e6: number): number {
  return e6 / COORD_SCALE;
}

/**
 * Packed coordinate list: `[lon0, lat0, dLon1, dLat1, ...]`. The first point
 * is absolute, every later point is the difference to the one before.
 */
export function packCoords(points: readonly PointE6[]): number[] {
  const out: number[] = [];
  let pl = 0;
  let pa = 0;
  for (const [lon, lat] of points) {
    out.push(lon - pl, lat - pa);
    pl = lon;
    pa = lat;
  }
  return out;
}

export function unpackCoords(packed: readonly number[]): PointE6[] {
  if (packed.length % 2 !== 0) {
    throw new RangeError("packed coordinates must have an even length");
  }
  const out: PointE6[] = [];
  let lon = 0;
  let lat = 0;
  for (let i = 0; i < packed.length; i += 2) {
    lon += packed[i]!;
    lat += packed[i + 1]!;
    out.push([lon, lat]);
  }
  return out;
}

/** Delta-encode one column of integers (first absolute). Used by tables. */
export function deltaEncode(values: readonly number[]): number[] {
  let prev = 0;
  return values.map((v) => {
    const d = v - prev;
    prev = v;
    return d;
  });
}

export function deltaDecode(deltas: readonly number[]): number[] {
  let acc = 0;
  return deltas.map((d) => (acc += d));
}
