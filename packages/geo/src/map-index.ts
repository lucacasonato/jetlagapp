// `MapIndex`: a decoded, read-only view of one map bundle with the spatial
// indexes the answer engine and the clients need (05 §2.5.1).
//
// Everything is derived from the bundle only. Layer files (FlatGeobuf), the
// street graph and the DEM are separate artifacts and are not read here.

import {
  COORD_SCALE,
  deltaDecode,
  type MapBundle,
  type NearLayerKey,
  type PackedCoords,
  POINT_CATEGORY_KEYS,
  type PointCategoryKey,
  TRANSIT_MODES,
  type TransitMode,
} from "./format/index.ts";
import { PointIndex, PolygonIndex, type PolygonInput } from "./indexes.ts";
import type { Coords } from "./shapes.ts";

const POINT_KEY_SET: ReadonlySet<string> = new Set(POINT_CATEGORY_KEYS);

/** Absolute `[lon, lat, ...]` in degrees from delta-packed 1e-6° integers. */
export function unpackToDegrees(packed: PackedCoords): Float64Array {
  const out = new Float64Array(packed.length);
  let lon = 0;
  let lat = 0;
  for (let i = 0; i < packed.length; i += 2) {
    lon += packed[i]!;
    lat += packed[i + 1]!;
    out[i] = lon / COORD_SCALE;
    out[i + 1] = lat / COORD_SCALE;
  }
  return out;
}

function degrees(deltaE6: readonly number[]): Float64Array {
  const abs = deltaDecode(deltaE6);
  const out = new Float64Array(abs.length);
  for (let i = 0; i < abs.length; i++) out[i] = abs[i]! / COORD_SCALE;
  return out;
}

export type StationSet = {
  readonly count: number;
  readonly ids: readonly string[];
  readonly names: readonly string[];
  readonly nameLength: readonly number[];
  readonly lon: Float64Array;
  readonly lat: Float64Array;
  readonly tz: readonly string[];
  /** Parent station position, or -1. */
  readonly parent: readonly number[];
  /** Bitmask over `TRANSIT_MODES`. */
  readonly modes: readonly number[];
  /** Position of a station id, or -1. */
  indexOf(id: string): number;
  readonly index: PointIndex;
};

export type PointCategorySet = {
  readonly key: PointCategoryKey;
  readonly enabled: boolean;
  readonly count: number;
  readonly ids: readonly string[];
  /** Curated name, or null. */
  readonly names: readonly (string | null)[];
  readonly lon: Float64Array;
  readonly lat: Float64Array;
  readonly openingHours: readonly (string | null)[];
  /** IANA zone, or null for the map's primary zone. */
  readonly tz: readonly (string | null)[];
  readonly provenance: readonly string[];
  indexOf(id: string): number;
  /** Built on first use. */
  readonly index: PointIndex;
};

export type LineView = {
  readonly id: string;
  readonly name: string;
  readonly color: number;
  readonly mode: TransitMode;
};

export type PatternView = {
  /** Position in `MapIndex.lines`. */
  readonly line: number;
  readonly headsign: string | null;
  /** Station positions in order. */
  readonly stations: readonly number[];
  /** Same length as `stations`: false for pass-through entries. */
  readonly stops: readonly boolean[];
  /** `[lon, lat, ...]` in degrees. */
  readonly shape: Float64Array;
  readonly source: "gtfs" | "osm";
  readonly tripCount: number | null;
  readonly weekdayMask: number | null;
  readonly serviceStart: string | null;
  readonly serviceEnd: string | null;
};

export type NearestFeature = {
  readonly featureId: string;
  readonly distanceCm: number;
};

export type NearFeature = {
  readonly featureId: string;
  /** Negative = inside. */
  readonly signedDistanceCm: number;
};

/** Per-station distances to the line and area layers (02 §2.5). */
export class StationFeatureIndex {
  readonly #bundle: MapBundle;

  constructor(bundle: MapBundle) {
    this.#bundle = bundle;
  }

  /** Layers with a nearest-feature column: fixed layers and `metro_line:<id>`. */
  get nearestLayers(): string[] {
    return Object.keys(this.#bundle.featureIndex.nearest);
  }

  get nearLayers(): string[] {
    return Object.keys(this.#bundle.featureIndex.near);
  }

  /** The nearest feature of `layer` to a station, or null if the layer is empty. */
  nearest(layer: string, station: number): NearestFeature | null {
    const cols = this.#bundle.featureIndex.nearest[layer];
    if (cols === undefined) throw new RangeError(`no layer ${layer}`);
    const f = cols.feature[station];
    const d = cols.dCm[station];
    if (f === undefined || d === undefined) {
      throw new RangeError(`no station ${station}`);
    }
    if (f < 0) return null;
    return { featureId: this.#bundle.strings[f]!, distanceCm: d };
  }

  /** Features of a polygon layer within the index radius of a station. */
  near(layer: NearLayerKey, station: number): NearFeature[] {
    const cols = this.#bundle.featureIndex.near[layer];
    if (cols === undefined) throw new RangeError(`no layer ${layer}`);
    const from = cols.start[station];
    const to = cols.start[station + 1];
    if (from === undefined || to === undefined) {
      throw new RangeError(`no station ${station}`);
    }
    const out: NearFeature[] = [];
    for (let i = from; i < to; i++) {
      out.push({
        featureId: this.#bundle.strings[cols.feature[i]!]!,
        signedDistanceCm: cols.dCm[i]!,
      });
    }
    return out;
  }

  /** Supported disk radii in metres. */
  get elevationRadiiM(): readonly number[] {
    return this.#bundle.featureIndex.elev.radiiM;
  }

  /** Ground elevation at the station in decimetres. */
  elevationCenterDm(station: number): number {
    return this.#bundle.featureIndex.elev.centerDm[station]!;
  }

  /** Min of abs(elevation) over the disk of radius `elevationRadiiM[r]`, dm. */
  minAbsElevationDm(radiusIndex: number, station: number): number {
    return this.#bundle.featureIndex.elev.minAbsDm[radiusIndex]![station]!;
  }

  maxAbsElevationDm(radiusIndex: number, station: number): number {
    return this.#bundle.featureIndex.elev.maxAbsDm[radiusIndex]![station]!;
  }
}

export type MapIndex = {
  readonly bundle: MapBundle;
  readonly mapVersionId: string;
  readonly geoAlgoVersion: string;
  readonly primaryTimeZone: string;
  /** A string-table entry. */
  string(ref: number): string;
  readonly stations: StationSet;
  /** Point categories by key. */
  readonly categories: ReadonlyMap<PointCategoryKey, PointCategorySet>;
  /** The border as one feature with id `border`. */
  readonly border: PolygonIndex;
  /** Exclusion zones by id. */
  readonly exclusions: PolygonIndex;
  readonly lines: readonly LineView[];
  readonly patterns: readonly PatternView[];
  readonly featureIndex: StationFeatureIndex;
};

export const BORDER_ID = "border";

function idLookup(ids: readonly string[]): (id: string) => number {
  const map = new Map<string, number>();
  ids.forEach((id, i) => map.set(id, i));
  return (id) => map.get(id) ?? -1;
}

function polygonInputs(
  id: string,
  polygons: readonly { readonly rings: readonly PackedCoords[] }[],
): PolygonInput {
  return {
    id,
    polygons: polygons.map((p) =>
      p.rings.map((r): Coords => unpackToDegrees(r))
    ),
  };
}

export function buildMapIndex(bundle: MapBundle): MapIndex {
  const str = (ref: number): string => bundle.strings[ref]!;
  const optStr = (ref: number): string | null => ref < 0 ? null : str(ref);

  const st = bundle.stations;
  const stationLon = degrees(st.lonE6);
  const stationLat = degrees(st.latE6);
  const stations: StationSet = {
    count: st.id.length,
    ids: st.id,
    names: st.name.map(str),
    nameLength: st.nameLength,
    lon: stationLon,
    lat: stationLat,
    tz: st.tz.map(str),
    parent: st.parent,
    modes: st.modes,
    indexOf: idLookup(st.id),
    index: new PointIndex(st.id, stationLon, stationLat),
  };

  const categories = new Map<PointCategoryKey, PointCategorySet>();
  for (const c of bundle.categories) {
    if (!POINT_KEY_SET.has(c.key) || c.features === undefined) continue;
    const f = c.features;
    const lon = degrees(f.lonE6);
    const lat = degrees(f.latE6);
    let index: PointIndex | undefined;
    categories.set(c.key as PointCategoryKey, {
      key: c.key as PointCategoryKey,
      enabled: c.enabled,
      count: f.id.length,
      ids: f.id,
      names: f.name.map(optStr),
      lon,
      lat,
      openingHours: f.openingHours.map(optStr),
      tz: f.tz.map(optStr),
      provenance: f.provenance.map(str),
      indexOf: idLookup(f.id),
      get index() {
        return index ??= new PointIndex(f.id, lon, lat);
      },
    });
  }

  const lines: LineView[] = bundle.lines.id.map((id, i) => ({
    id,
    name: str(bundle.lines.name[i]!),
    color: bundle.lines.color[i]!,
    mode: TRANSIT_MODES[bundle.lines.mode[i]!]!,
  }));

  const pt = bundle.patterns;
  const patterns: PatternView[] = pt.line.map((line, i) => ({
    line,
    headsign: optStr(pt.headsign[i]!),
    stations: pt.station[i]!,
    stops: [...pt.stops[i]!].map((ch) => ch === "1"),
    shape: unpackToDegrees(pt.shape[i]!),
    source: pt.source[i]!,
    tripCount: pt.tripCount[i]!,
    weekdayMask: pt.weekdayMask[i]!,
    serviceStart: pt.serviceStart[i]!,
    serviceEnd: pt.serviceEnd[i]!,
  }));

  return {
    bundle,
    mapVersionId: bundle.mapVersionId,
    geoAlgoVersion: bundle.geoAlgoVersion,
    primaryTimeZone: bundle.primaryTimeZone,
    string: str,
    stations,
    categories,
    border: new PolygonIndex([
      polygonInputs(BORDER_ID, bundle.border.polygons),
    ]),
    exclusions: new PolygonIndex(
      bundle.exclusions.map((e) => polygonInputs(e.id, e.polygons)),
    ),
    lines,
    patterns,
    featureIndex: new StationFeatureIndex(bundle),
  };
}
