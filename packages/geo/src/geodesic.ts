// Geodesic distance on WGS84 (02 §4.2.1, 05 §2.5.2).
//
// Every decision uses Karney's algorithm (GeographicLib). Inputs are
// quantized to 1e-7 degrees, and distances are compared after rounding to
// integer centimetres. Planar or spherical math is only used to pick
// candidates, always with a safety margin.

import * as geographiclib from "geographiclib-geodesic";

// The package is CommonJS: Node and Deno expose it as `default`, bundlers as
// named exports.
const lib: typeof geographiclib =
  (geographiclib as unknown as { default?: typeof geographiclib }).default ??
    geographiclib;

export const WGS84 = lib.Geodesic.WGS84;
export const GEODESIC_MASK = {
  distance: lib.Geodesic.DISTANCE,
  distanceAzimuth: lib.Geodesic.DISTANCE | lib.Geodesic.AZIMUTH,
  position: lib.Geodesic.LATITUDE | lib.Geodesic.LONGITUDE |
    lib.Geodesic.AZIMUTH,
} as const;
/** Sine and cosine of an angle in degrees (exact at multiples of 90). */
export function sincosd(degrees: number): { s: number; c: number } {
  return lib.Math.sincosd(degrees);
}

/** WGS84 equatorial radius in metres. */
export const EARTH_A = lib.Constants.WGS84.a;

/** A position in degrees. */
export type LonLat = { readonly lon: number; readonly lat: number };

/** Coordinates are quantized to this many steps per degree (1e-7°). */
export const QUANTIZATION = 10_000_000;

export function quantizeDeg(deg: number): number {
  const q = Math.round(deg * QUANTIZATION) / QUANTIZATION;
  return q === 0 ? 0 : q;
}

export function isLonLat(p: LonLat): boolean {
  return Number.isFinite(p.lon) && Number.isFinite(p.lat) &&
    p.lat >= -90 && p.lat <= 90;
}

/** Longitude wrapped into [-180, 180]. */
export function wrapLon(lon: number): number {
  return lon >= -180 && lon <= 180
    ? lon
    : ((lon + 180) % 360 + 360) % 360 - 180;
}

/**
 * Quantized copy of a position, with the longitude wrapped into [-180, 180].
 * Throws `RangeError` for invalid input.
 */
export function quantize(p: LonLat): LonLat {
  if (!isLonLat(p)) throw new RangeError("invalid coordinates");
  return { lon: quantizeDeg(wrapLon(p.lon)), lat: quantizeDeg(p.lat) };
}

/** Round metres to integer centimetres (half up). */
export function roundToCm(metres: number): number {
  return Math.round(metres * 100);
}

/** Geodesic distance in metres between two positions (quantized to 1e-7°). */
export function geodesicDistanceM(a: LonLat, b: LonLat): number {
  const qa = quantize(a);
  const qb = quantize(b);
  return WGS84.Inverse(qa.lat, qa.lon, qb.lat, qb.lon, GEODESIC_MASK.distance)
    .s12!;
}

/** Geodesic distance rounded to integer centimetres. */
export function geodesicDistanceCm(a: LonLat, b: LonLat): number {
  return roundToCm(geodesicDistanceM(a, b));
}

/** Bytewise (UTF-8) order of stable ids, which is code point order. */
export function compareStableIds(a: string, b: string): number {
  if (a === b) return 0;
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const ca = a.codePointAt(i)!;
    const cb = b.codePointAt(j)!;
    if (ca !== cb) return ca < cb ? -1 : 1;
    i += ca > 0xffff ? 2 : 1;
    j += cb > 0xffff ? 2 : 1;
  }
  return i < a.length ? 1 : j < b.length ? -1 : 0;
}

export type DegreeBox = {
  readonly minLon: number;
  readonly minLat: number;
  readonly maxLon: number;
  readonly maxLat: number;
};

/**
 * Boxes in degrees that contain every point within `radiusM` metres of `p`
 * (more than one box when the search wraps over the antimeridian). The
 * margins are conservative: 110 km per degree of latitude and 111 km per
 * degree of longitude at the highest latitude the disk reaches.
 */
export function boxesAround(p: LonLat, radiusM: number): DegreeBox[] {
  const r = radiusM * 1.01 + 1;
  const dLat = r / 110_000;
  const minLat = Math.max(-90, p.lat - dLat);
  const maxLat = Math.min(90, p.lat + dLat);
  const edgeLat = Math.max(Math.abs(minLat), Math.abs(maxLat));
  if (edgeLat >= 89.5) {
    return [{ minLon: -180, minLat, maxLon: 180, maxLat }];
  }
  const dLon = r / (111_000 * Math.cos(edgeLat * Math.PI / 180));
  if (dLon >= 180) return [{ minLon: -180, minLat, maxLon: 180, maxLat }];
  const lo = p.lon - dLon;
  const hi = p.lon + dLon;
  const boxes: DegreeBox[] = [{
    minLon: Math.max(-180, lo),
    minLat,
    maxLon: Math.min(180, hi),
    maxLat,
  }];
  if (lo < -180) {
    boxes.push({ minLon: lo + 360, minLat, maxLon: 180, maxLat });
  }
  if (hi > 180) {
    boxes.push({ minLon: -180, minLat, maxLon: hi - 360, maxLat });
  }
  return boxes;
}
