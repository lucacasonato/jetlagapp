// Layer files and the street file as the answer engine's input (02 §2.5).
//
// A layer file is FlatGeobuf, EPSG:4326, one geometry type per file
// (`LAYER_FILE_SPECS`). Features come out in file order. Polygon rings are
// closed and wound as GeoJSON has them (exterior counter-clockwise, holes
// clockwise), whatever the writer did.

import type { LayerFeature, LonLatTuple, StreetWay } from "../answer/types.ts";
import { LAYER_FILE_SPECS, type LayerFileKey } from "../format/index.ts";
import {
  type Bbox,
  FgbError,
  type FgbFeature,
  type FgbGeometry,
  FlatGeobuf,
} from "./flatgeobuf.ts";

export type ReadOptions = {
  /** Only features whose bounding box meets this one. Uses the R-tree. */
  readonly bbox?: Bbox;
};

function pairs(xy: Float64Array): LonLatTuple[] {
  const out: LonLatTuple[] = [];
  for (let i = 0; i < xy.length; i += 2) out.push([xy[i]!, xy[i + 1]!]);
  return out;
}

/** Twice the signed area in degrees: positive when counter-clockwise. */
function signedArea(ring: readonly LonLatTuple[]): number {
  let sum = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    sum += ring[j]![0] * ring[i]![1] - ring[i]![0] * ring[j]![1];
  }
  return sum;
}

function closedRing(xy: Float64Array, exterior: boolean): LonLatTuple[] | null {
  const ring = pairs(xy);
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first === undefined || last === undefined) return null;
  if (first[0] !== last[0] || first[1] !== last[1]) ring.push(first);
  if (ring.length < 4) return null;
  const ccw = signedArea(ring) > 0;
  return ccw === exterior ? ring : ring.reverse();
}

function lines(geometry: FgbGeometry): LonLatTuple[][] {
  if (geometry.kind !== "lines") throw new FgbError("expected lines");
  return geometry.lines.map(pairs).filter((l) => l.length >= 2);
}

function polygons(geometry: FgbGeometry): LonLatTuple[][][] {
  if (geometry.kind !== "polygons") throw new FgbError("expected polygons");
  const out: LonLatTuple[][][] = [];
  for (const rings of geometry.polygons) {
    const exterior = rings[0] === undefined ? null : closedRing(rings[0], true);
    if (exterior === null) continue;
    const polygon = [exterior];
    for (const hole of rings.slice(1)) {
      const ring = closedRing(hole, false);
      if (ring !== null) polygon.push(ring);
    }
    out.push(polygon);
  }
  return out;
}

function idOf(feature: FgbFeature): string {
  const id = feature.properties["id"];
  if (typeof id === "string" && id !== "") return id;
  if (typeof id === "number") return String(id);
  throw new FgbError("feature without an id");
}

function nameOf(feature: FgbFeature): string | undefined {
  const name = feature.properties["name"];
  return typeof name === "string" && name !== "" ? name : undefined;
}

function open(bytes: Uint8Array, geometry: string): FlatGeobuf {
  const file = FlatGeobuf.open(bytes);
  if (file.header.crsCode !== 4326) {
    throw new FgbError(`crs is ${file.header.crsCode}, not 4326`);
  }
  if (file.header.geometryType !== geometry) {
    throw new FgbError(`geometry type is ${file.header.geometryType}`);
  }
  return file;
}

/** Reads the layer file of `layer`. Features without geometry are dropped. */
export function readLayerFile(
  bytes: Uint8Array,
  layer: LayerFileKey,
  options: ReadOptions = {},
): LayerFeature[] {
  const spec = LAYER_FILE_SPECS[layer];
  const file = open(bytes, spec.geometry);
  const out: LayerFeature[] = [];
  for (const feature of file.features(options.bbox)) {
    if (feature.geometry === null) continue;
    const name = nameOf(feature);
    const level = feature.properties["level"];
    const common = {
      id: idOf(feature),
      ...(name === undefined ? {} : { name }),
      ...(typeof level === "number" && Number.isInteger(level)
        ? { level }
        : {}),
    };
    if (spec.geometry === "MultiLineString") {
      const coordinates = lines(feature.geometry);
      if (coordinates.length === 0) continue;
      out.push({
        ...common,
        geometry: { type: "MultiLineString", coordinates },
      });
    } else {
      const coordinates = polygons(feature.geometry);
      if (coordinates.length === 0) continue;
      out.push({
        ...common,
        geometry: { type: "MultiPolygon", coordinates },
      });
    }
  }
  return out;
}

/**
 * Reads the street file. A way is one line: a feature of several lines gives
 * one way per line, the first with the feature's id and the others with
 * `{id}~{n}`, so ids stay unique and the street keeps its lowest id.
 */
export function readStreetFile(
  bytes: Uint8Array,
  options: ReadOptions = {},
): StreetWay[] {
  const file = open(bytes, "MultiLineString");
  const out: StreetWay[] = [];
  for (const feature of file.features(options.bbox)) {
    if (feature.geometry === null) continue;
    const id = idOf(feature);
    const name = nameOf(feature);
    lines(feature.geometry).forEach((line, n) => {
      out.push({
        id: n === 0 ? id : `${id}~${n}`,
        ...(name === undefined ? {} : { name }),
        line,
      });
    });
  }
  return out;
}
