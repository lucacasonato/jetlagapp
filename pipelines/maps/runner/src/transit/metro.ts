// The metro line layer (02 §1.9, §2.5): one feature per line of a metro-like
// mode, the geometry of its patterns. The feature id is the line id of the
// bundle, so `metro_line:<id>` entries of the feature index name the same line.
import type { ClipArea } from "@jetlag/geo";
import type { TransitMode } from "@jetlag/geo/format";
import type { FeatureTools } from "../features/tools.ts";
import { quantizeLine, writeSeq } from "../features/seq.ts";
import type { LayerOutput } from "../features/step.ts";
import type { Network } from "./patterns.ts";

/** Metro and light rail lines, and monorails (02 §1.9); not commuter rail or trams. */
export const METRO_LINE_MODES: readonly TransitMode[] = [
  "metro",
  "light_rail",
  "monorail",
];

export const isMetroLineMode = (mode: TransitMode): boolean =>
  METRO_LINE_MODES.includes(mode);

export interface MetroFeature {
  id: string;
  name: string;
  /** MultiLineString coordinates on the 1e-6 degree grid. */
  coordinates: [number, number][][];
}

type BBox = readonly [number, number, number, number];
/** What the layer is cut to: a box, or the drawn border with its cut-outs and zones. */
export type MetroArea = BBox | ClipArea;

/**
 * The parts of a path inside the area. A box, or an undrawn border with
 * nothing cut out of it, takes the box path.
 */
function clipPath(
  points: readonly (readonly [number, number])[],
  area: MetroArea,
): [number, number][][] {
  if (Array.isArray(area)) return clipToBBox(points, area as BBox);
  const a = area as ClipArea;
  if (!a.drawn && a.featureArea === a.border) return clipToBBox(points, a.bbox);
  return a.clipLine(points);
}

/** The parts of a path inside the bbox (Liang-Barsky on each segment, joined again). */
export function clipToBBox(
  points: readonly (readonly [number, number])[],
  bbox: BBox,
): [number, number][][] {
  const [x0, y0, x1, y1] = bbox;
  const parts: [number, number][][] = [];
  let current: [number, number][] = [];
  const flush = () => {
    if (current.length >= 2) parts.push(current);
    current = [];
  };
  for (let i = 1; i < points.length; i++) {
    const [ax, ay] = points[i - 1]!;
    const [bx, by] = points[i]!;
    const dx = bx - ax;
    const dy = by - ay;
    let t0 = 0;
    let t1 = 1;
    let inside = true;
    for (
      const [p, q] of [
        [-dx, ax - x0],
        [dx, x1 - ax],
        [-dy, ay - y0],
        [dy, y1 - ay],
      ] as const
    ) {
      if (p === 0) {
        if (q < 0) inside = false;
      } else {
        const t = q / p;
        if (p < 0) t0 = Math.max(t0, t);
        else t1 = Math.min(t1, t);
      }
    }
    if (!inside || t0 > t1) {
      flush();
      continue;
    }
    const start: [number, number] = [ax + t0 * dx, ay + t0 * dy];
    const end: [number, number] = [ax + t1 * dx, ay + t1 * dy];
    const last = current.at(-1);
    // A piece that starts where the last one ended continues it.
    if (last === undefined || last[0] !== start[0] || last[1] !== start[1]) {
      flush();
      current.push(start);
    }
    current.push(end);
    // The segment left the bbox: the next piece starts a new part.
    if (t1 < 1) flush();
  }
  flush();
  return parts;
}

/**
 * The features of the layer, ordered by id. Geometry is clipped to the border.
 * A line with nothing inside it has no feature. Patterns that follow the same
 * track (one per direction, or the same shape twice) are kept once.
 */
export function metroFeatures(
  network: Network,
  bbox: MetroArea,
): MetroFeature[] {
  const shapes = new Map<number, Map<string, [number, number][]>>();
  for (const pattern of network.patterns) {
    const line = network.lines[pattern.line]!;
    if (!isMetroLineMode(line.mode)) continue;
    for (const part of clipPath(pattern.shape, bbox)) {
      const points = quantizeLine(part) as [number, number][];
      if (points.length < 2) continue;
      const forward = points.join(";");
      const backward = points.toReversed().join(";");
      // A shape and its reverse are one track; the smaller text names it.
      const key = forward < backward ? forward : backward;
      const known = shapes.get(pattern.line) ??
        new Map<string, [number, number][]>();
      if (!known.has(key)) known.set(key, points);
      shapes.set(pattern.line, known);
    }
  }
  const out: MetroFeature[] = [];
  for (const [index, byKey] of shapes) {
    const line = network.lines[index]!;
    out.push({
      id: line.id,
      name: line.name,
      coordinates: [...byKey.keys()].sort().map((k) => byKey.get(k)!),
    });
  }
  return out.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/** Ids of the lines in the layer. */
export function metroLineIds(network: Network, bbox: MetroArea): string[] {
  return metroFeatures(network, bbox).map((f) => f.id);
}

/**
 * Writes `layer-metro_line.fgb` (FlatGeobuf, packed R-tree) into `work`.
 * Returns null when the map has no metro line.
 */
export async function writeMetroLayer(
  network: Network,
  bbox: MetroArea,
  work: string,
  tools: Pick<FeatureTools, "toFlatGeobuf">,
): Promise<LayerOutput | null> {
  const features = metroFeatures(network, bbox);
  if (features.length === 0) return null;
  const seq = `${work}/metro_line.geojsonseq`;
  await writeSeq(
    seq,
    features.map((f) => ({
      geometry: { type: "MultiLineString", coordinates: f.coordinates },
      properties: {
        id: f.id,
        lineId: f.id,
        ...(f.name === "" ? {} : { name: f.name }),
      },
    })),
  );
  const path = `${work}/layer-metro_line.fgb`;
  await tools.toFlatGeobuf(seq, path, "metro_line", "line");
  return { layer: "metro_line", path, features: features.length };
}
