// Local planar frame in metres around a map's centre. Good enough for
// synthetic data: the feature index of a synthetic map is computed in this
// frame and is not the authoritative geodesic result (02 §4.2.1).

export type XY = readonly [x: number, y: number];

export class Plane {
  readonly kx: number;
  readonly ky = 110_540;

  constructor(readonly lon0: number, readonly lat0: number) {
    this.kx = 111_320 * Math.cos((lat0 * Math.PI) / 180);
  }

  toXY(lon: number, lat: number): XY {
    return [(lon - this.lon0) * this.kx, (lat - this.lat0) * this.ky];
  }

  toLonLat(x: number, y: number): [lon: number, lat: number] {
    return [this.lon0 + x / this.kx, this.lat0 + y / this.ky];
  }
}

export function pointInPolygon(
  x: number,
  y: number,
  ring: readonly XY[],
): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

export function polygonArea(ring: readonly XY[]): number {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    a += ring[j]![0] * ring[i]![1] - ring[i]![0] * ring[j]![1];
  }
  return Math.abs(a) / 2;
}

export function distToSegment(
  px: number,
  py: number,
  a: XY,
  b: XY,
): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  let t = len2 === 0 ? 0 : ((px - a[0]) * dx + (py - a[1]) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (a[0] + t * dx), py - (a[1] + t * dy));
}

export function distToPolyline(
  px: number,
  py: number,
  line: readonly XY[],
): number {
  let best = Infinity;
  for (let i = 1; i < line.length; i++) {
    best = Math.min(best, distToSegment(px, py, line[i - 1]!, line[i]!));
  }
  return best;
}

export type Rect = { x0: number; y0: number; x1: number; y1: number };

/** Negative inside (distance to the nearest edge), positive outside. */
export function signedDistToRect(px: number, py: number, r: Rect): number {
  const dx = Math.max(r.x0 - px, 0, px - r.x1);
  const dy = Math.max(r.y0 - py, 0, py - r.y1);
  if (dx > 0 || dy > 0) return Math.hypot(dx, dy);
  return -Math.min(px - r.x0, r.x1 - px, py - r.y0, r.y1 - py);
}

/** Z-order key of a point inside a bbox, for spatially coherent ordering. */
export function mortonKey(
  x: number,
  y: number,
  bbox: Rect,
): number {
  const qx = Math.min(
    65535,
    Math.max(0, Math.floor(((x - bbox.x0) / (bbox.x1 - bbox.x0)) * 65536)),
  );
  const qy = Math.min(
    65535,
    Math.max(0, Math.floor(((y - bbox.y0) / (bbox.y1 - bbox.y0)) * 65536)),
  );
  let key = 0;
  for (let bit = 0; bit < 16; bit++) {
    key += ((qx >> bit) & 1) * 2 ** (2 * bit) +
      ((qy >> bit) & 1) * 2 ** (2 * bit + 1);
  }
  return key;
}
