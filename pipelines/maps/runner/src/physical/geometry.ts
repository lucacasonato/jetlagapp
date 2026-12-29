import type { BBoxDeg, BuildInputs } from "@jetlag/maps-protocol";
import { clipAreaOf } from "../area.ts";

/** `[lon, lat]` in degrees. */
export type LonLat = readonly [number, number];
/** A closed ring (first point repeated at the end). */
export type Ring = readonly LonLat[];
/** Outer ring first, then holes. */
export type PolygonDeg = readonly Ring[];

/**
 * Where layers are cut (02 §1.3, §1.4, §1.9): features exist only inside the
 * border, and inside exclusion zones only when the map says they count.
 */
export interface ClipRegion {
  /** The border, as polygons in lon/lat degrees. */
  border: readonly PolygonDeg[];
  exclusions: readonly PolygonDeg[];
  /** `MapDraft.featuresInExclusionsCount`. */
  featuresInExclusionsCount: boolean;
  /** Bounding box of the border. */
  bbox: BBoxDeg;
}

/** Densify edges so that a straight edge in degrees stays on its parallel. */
const MAX_EDGE_DEG = 0.01;

const M_PER_DEG_LAT = 110_574;
const M_PER_DEG_LON_EQUATOR = 111_320;

export function rectangleRing(bbox: BBoxDeg): Ring {
  const [minLon, minLat, maxLon, maxLat] = bbox;
  return [
    [minLon, minLat],
    [maxLon, minLat],
    [maxLon, maxLat],
    [minLon, maxLat],
    [minLon, minLat],
  ];
}

/**
 * The region of a build: the border the author drew with its cut-outs, and the
 * exclusion zones. Without drawn shapes the border is the bounding box.
 */
export function clipRegionOf(inputs: BuildInputs): ClipRegion {
  const area = clipAreaOf(inputs);
  return {
    border: area.border,
    exclusions: area.exclusions.flatMap((z) => z.polygons),
    featuresInExclusionsCount: area.featuresInExclusionsCount,
    bbox: inputs.border.bbox,
  };
}

/** Bounding box grown by `meters` on every side, clamped to the world. */
export function expandBbox(bbox: BBoxDeg, meters: number): BBoxDeg {
  const [minLon, minLat, maxLon, maxLat] = bbox;
  const dLat = meters / M_PER_DEG_LAT;
  const lat = Math.min(
    85,
    Math.max(Math.abs(minLat), Math.abs(maxLat)) + dLat,
  );
  const dLon = meters / (M_PER_DEG_LON_EQUATOR * Math.cos(lat * Math.PI / 180));
  return [
    Math.max(-180, minLon - dLon),
    Math.max(-85, minLat - dLat),
    Math.min(180, maxLon + dLon),
    Math.min(85, maxLat + dLat),
  ];
}

/** Adds points so that no edge is longer than `MAX_EDGE_DEG`. */
export function densifyRing(ring: Ring, maxDeg = MAX_EDGE_DEG): Ring {
  const out: LonLat[] = [];
  for (let i = 0; i + 1 < ring.length; i++) {
    const [x0, y0] = ring[i]!;
    const [x1, y1] = ring[i + 1]!;
    const steps = Math.max(
      1,
      Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) / maxDeg),
    );
    for (let s = 0; s < steps; s++) {
      out.push([x0 + (x1 - x0) * s / steps, y0 + (y1 - y0) * s / steps]);
    }
  }
  out.push(ring[ring.length - 1]!);
  return out;
}

const num = (n: number) => String(Number(n.toFixed(7)));

/** WKT `MULTIPOLYGON` of polygons in degrees; edges are densified. */
export function multiPolygonWkt(polygons: readonly PolygonDeg[]): string {
  if (polygons.length === 0) return "MULTIPOLYGON EMPTY";
  const body = polygons.map((polygon) =>
    "(" +
    polygon.map((ring) =>
      "(" +
      densifyRing(ring).map(([x, y]) => `${num(x)} ${num(y)}`).join(", ") +
      ")"
    ).join(", ") +
    ")"
  ).join(", ");
  return `MULTIPOLYGON (${body})`;
}

/** WKT of a bounding box, densified. */
export function bboxWkt(bbox: BBoxDeg): string {
  return multiPolygonWkt([[rectangleRing(bbox)]]);
}

/** PROJ string of the azimuthal equidistant projection centred on the bbox. */
export function aeqdProj(bbox: BBoxDeg): string {
  const lon = (bbox[0] + bbox[2]) / 2;
  const lat = (bbox[1] + bbox[3]) / 2;
  return `+proj=aeqd +lat_0=${num(lat)} +lon_0=${
    num(lon)
  } +datum=WGS84 +units=m +no_defs`;
}

/** A SQL string literal. Paths and generated text only, never user input. */
export function sqlString(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}
