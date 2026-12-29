// Small planar and spherical helpers for the feature step. Inputs are GeoJSON
// positions `[lon, lat]` in degrees.
import type { ClipArea } from "@jetlag/geo";
import type { BBoxDeg } from "@jetlag/maps-protocol";

export type Position = readonly [number, number];
/** Outer ring first, then holes. Rings may or may not repeat the first point. */
export type PolygonRings = readonly (readonly Position[])[];

const EARTH_R = 6_371_008.8;
const RAD = Math.PI / 180;
const M_PER_DEG = EARTH_R * RAD;

export type Geometry =
  | { type: "Point"; coordinates: Position }
  | { type: "LineString"; coordinates: readonly Position[] }
  | { type: "Polygon"; coordinates: PolygonRings }
  | { type: "MultiPolygon"; coordinates: readonly PolygonRings[] };

export function haversineM(a: Position, b: Position): number {
  const dLat = (b[1] - a[1]) * RAD;
  const dLon = (b[0] - a[0]) * RAD;
  const h = Math.sin(dLat / 2) ** 2 +
    Math.cos(a[1] * RAD) * Math.cos(b[1] * RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Area of one ring in m², positive. Spherical excess; the error is well below 1% at city scale. */
export function ringAreaM2(ring: readonly Position[]): number {
  let sum = 0;
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % n]!;
    sum += (b[0] - a[0]) * RAD *
      (2 + Math.sin(a[1] * RAD) + Math.sin(b[1] * RAD));
  }
  return Math.abs(sum * EARTH_R * EARTH_R / 2);
}

export function polygonAreaM2(rings: PolygonRings): number {
  let area = 0;
  rings.forEach((ring, i) => {
    area += (i === 0 ? 1 : -1) * ringAreaM2(ring);
  });
  return Math.max(0, area);
}

export function geometryAreaHa(g: Geometry): number | undefined {
  if (g.type === "Polygon") return polygonAreaM2(g.coordinates) / 10_000;
  if (g.type === "MultiPolygon") {
    let sum = 0;
    for (const p of g.coordinates) sum += polygonAreaM2(p);
    return sum / 10_000;
  }
  return undefined;
}

function pointInRing(p: Position, ring: readonly Position[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!;
    const b = ring[j]!;
    if (
      (a[1] > p[1]) !== (b[1] > p[1]) &&
      p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]
    ) inside = !inside;
  }
  return inside;
}

export function pointInPolygon(p: Position, rings: PolygonRings): boolean {
  if (!pointInRing(p, rings[0]!)) return false;
  for (let i = 1; i < rings.length; i++) {
    if (pointInRing(p, rings[i]!)) return false;
  }
  return true;
}

export function polygonParts(g: Geometry): PolygonRings[] {
  if (g.type === "Polygon") return [g.coordinates];
  if (g.type === "MultiPolygon") return [...g.coordinates];
  return [];
}

export function pointInGeometry(p: Position, g: Geometry): boolean {
  return polygonParts(g).some((rings) => pointInPolygon(p, rings));
}

export function bboxOfGeometry(g: Geometry): BBoxDeg {
  let minLon = Infinity,
    minLat = Infinity,
    maxLon = -Infinity,
    maxLat = -Infinity;
  const visit = (p: Position) => {
    if (p[0] < minLon) minLon = p[0];
    if (p[0] > maxLon) maxLon = p[0];
    if (p[1] < minLat) minLat = p[1];
    if (p[1] > maxLat) maxLat = p[1];
  };
  if (g.type === "Point") visit(g.coordinates);
  else if (g.type === "LineString") g.coordinates.forEach(visit);
  else {
    for (const rings of polygonParts(g)) rings[0]!.forEach(visit);
  }
  return [minLon, minLat, maxLon, maxLat];
}

/** Distance in metres from `p` to the box, 0 inside. */
export function distanceToBboxM(p: Position, bbox: BBoxDeg): number {
  const lon = Math.min(Math.max(p[0], bbox[0]), bbox[2]);
  const lat = Math.min(Math.max(p[1], bbox[1]), bbox[3]);
  if (lon === p[0] && lat === p[1]) return 0;
  return haversineM(p, [lon, lat]);
}

/**
 * Metres from `p` to the border, 0 where a feature exists (02 §1.9), `Infinity`
 * beyond `capM`. Without a drawn border this is the distance to the box. A
 * feature inside an exclusion zone whose features do not count is outside.
 */
export function distanceToBorderM(
  p: Position,
  bbox: BBoxDeg,
  area?: ClipArea,
  capM = Infinity,
): number {
  const d = area?.drawn
    ? area.distanceToBorderM(p[0], p[1], capM)
    : distanceToBboxM(p, bbox);
  if (
    d === 0 && area !== undefined && !area.featuresInExclusionsCount &&
    area.inExclusion(p[0], p[1])
  ) return Infinity;
  return d;
}

/** The point halfway along a line, measured on the sphere. */
export function lineMidpoint(line: readonly Position[]): Position {
  if (line.length === 1) return line[0]!;
  const lengths: number[] = [];
  let total = 0;
  for (let i = 1; i < line.length; i++) {
    const d = haversineM(line[i - 1]!, line[i]!);
    lengths.push(d);
    total += d;
  }
  let remaining = total / 2;
  for (let i = 0; i < lengths.length; i++) {
    const d = lengths[i]!;
    if (remaining <= d || i === lengths.length - 1) {
      const t = d === 0 ? 0 : Math.min(1, remaining / d);
      const a = line[i]!;
      const b = line[i + 1]!;
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    }
    remaining -= d;
  }
  return line[0]!;
}

/**
 * Pole of inaccessibility of a polygon (Mapbox `polylabel`), in a local
 * metric frame, to `precisionM`. The search stops after `maxCells` cells, so a
 * huge ragged park still ends; the best cell so far is then returned.
 */
export function poleOfInaccessibility(
  rings: PolygonRings,
  precisionM = 1,
  maxCells = 200_000,
): Position {
  const outer = rings[0]!;
  const lat0 = outer.reduce((s, p) => s + p[1], 0) / outer.length;
  const lon0 = outer.reduce((s, p) => s + p[0], 0) / outer.length;
  const kx = M_PER_DEG * Math.cos(lat0 * RAD);
  const project = (p: Position): [number, number] => [
    (p[0] - lon0) * kx,
    (p[1] - lat0) * M_PER_DEG,
  ];
  const local = rings.map((r) => r.map(project));

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of local[0]!) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const width = maxX - minX;
  const height = maxY - minY;
  const cellSize = Math.min(width, height);
  const unproject = (x: number, y: number): Position => [
    lon0 + x / kx,
    lat0 + y / M_PER_DEG,
  ];
  if (cellSize === 0) return unproject(minX, minY);

  // Signed distance to the polygon outline, positive inside.
  const pointDistance = (x: number, y: number): number => {
    let inside = false;
    let minSq = Infinity;
    for (const ring of local) {
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const a = ring[i]!;
        const b = ring[j]!;
        if (
          (a[1] > y) !== (b[1] > y) &&
          x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]
        ) inside = !inside;
        minSq = Math.min(minSq, segmentDistSq(x, y, a, b));
      }
    }
    return (inside ? 1 : -1) * Math.sqrt(minSq);
  };

  type Cell = { x: number; y: number; h: number; d: number; max: number };
  const makeCell = (x: number, y: number, h: number): Cell => {
    const d = pointDistance(x, y);
    return { x, y, h, d, max: d + h * Math.SQRT2 };
  };

  const queue: Cell[] = [];
  const push = (cell: Cell) => {
    // Keep sorted ascending by `max`; pop from the end. Binary insert.
    let lo = 0;
    let hi = queue.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (queue[mid]!.max < cell.max) lo = mid + 1;
      else hi = mid;
    }
    queue.splice(lo, 0, cell);
  };

  let h = cellSize / 2;
  for (let x = minX; x < maxX; x += cellSize) {
    for (let y = minY; y < maxY; y += cellSize) {
      push(makeCell(x + h, y + h, h));
    }
  }

  // Start from the centroid of the outer ring, which is often good.
  let cx = 0, cy = 0, area = 0;
  const outerLocal = local[0]!;
  for (let i = 0, j = outerLocal.length - 1; i < outerLocal.length; j = i++) {
    const a = outerLocal[i]!;
    const b = outerLocal[j]!;
    const f = a[0] * b[1] - b[0] * a[1];
    cx += (a[0] + b[0]) * f;
    cy += (a[1] + b[1]) * f;
    area += f * 3;
  }
  let best = area === 0
    ? makeCell(outerLocal[0]![0], outerLocal[0]![1], 0)
    : makeCell(cx / area, cy / area, 0);
  const bbCell = makeCell(minX + width / 2, minY + height / 2, 0);
  if (bbCell.d > best.d) best = bbCell;

  let cells = 0;
  while (queue.length > 0 && cells++ < maxCells) {
    const cell = queue.pop()!;
    if (cell.d > best.d) best = cell;
    if (cell.max - best.d <= precisionM) continue;
    h = cell.h / 2;
    push(makeCell(cell.x - h, cell.y - h, h));
    push(makeCell(cell.x + h, cell.y - h, h));
    push(makeCell(cell.x - h, cell.y + h, h));
    push(makeCell(cell.x + h, cell.y + h, h));
  }
  return unproject(best.x, best.y);
}

function segmentDistSq(
  px: number,
  py: number,
  a: readonly [number, number],
  b: readonly [number, number],
): number {
  let x = a[0];
  let y = a[1];
  let dx = b[0] - x;
  let dy = b[1] - y;
  if (dx !== 0 || dy !== 0) {
    const t = ((px - x) * dx + (py - y) * dy) / (dx * dx + dy * dy);
    if (t > 1) {
      x = b[0];
      y = b[1];
    } else if (t > 0) {
      x += dx * t;
      y += dy * t;
    }
  }
  dx = px - x;
  dy = py - y;
  return dx * dx + dy * dy;
}

/** The representative point of an area: the pole of inaccessibility of its largest part. */
export function areaIcon(g: Geometry): Position {
  const parts = polygonParts(g);
  let best = parts[0]!;
  let bestArea = -1;
  for (const part of parts) {
    const a = polygonAreaM2(part);
    if (a > bestArea) {
      best = part;
      bestArea = a;
    }
  }
  return poleOfInaccessibility(best);
}
