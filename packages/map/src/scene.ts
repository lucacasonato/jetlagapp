// The map's data as GeoJSON for the GL sources, built once from a map version
// (the bundle through `MapIndex`, plus the layer files when they were read).
// Nothing here is role-specific: it holds the public, authoritative map.
// Players, zones and elimination are separate inputs of `MapSurface`.

import type { LayerFeature, MapIndex } from "@jetlag/geo";
import { unpackToDegrees } from "@jetlag/geo";
import type { PointCategoryKey } from "@jetlag/geo/format";
import { POI_CATEGORY_KEYS } from "./shapes.ts";

export type Position = readonly [number, number];

export interface Feature<G, P> {
  readonly type: "Feature";
  readonly id?: string | number;
  readonly geometry: G;
  readonly properties: P;
}

export interface FeatureCollection<G, P> {
  readonly type: "FeatureCollection";
  readonly features: readonly Feature<G, P>[];
}

export interface PointGeometry {
  readonly type: "Point";
  readonly coordinates: Position;
}
export interface LineGeometry {
  readonly type: "LineString";
  readonly coordinates: readonly Position[];
}
export interface MultiLineGeometry {
  readonly type: "MultiLineString";
  readonly coordinates: readonly (readonly Position[])[];
}
export interface PolygonGeometry {
  readonly type: "Polygon";
  readonly coordinates: readonly (readonly Position[])[];
}
export interface MultiPolygonGeometry {
  readonly type: "MultiPolygon";
  readonly coordinates: readonly (readonly (readonly Position[])[])[];
}

export const STATION_STATES = [
  "default",
  "candidate",
  "eliminated",
  "selected",
  "revealed",
  "timeTrap",
] as const;
export type StationState = (typeof STATION_STATES)[number];

export interface StationProps {
  readonly id: string;
  readonly name: string;
  readonly state: StationState;
}
export interface PoiProps {
  readonly id: string;
  readonly name: string;
  readonly category: PointCategoryKey;
  /** The toggle that shows or hides it: `pois:<category>`. */
  readonly layerId: string;
}
export interface DivisionProps {
  readonly id: string;
  readonly name: string;
  readonly level: number;
  /** The toggle that shows or hides it: `adminDivisions:<level>`. */
  readonly layerId: string;
}
export interface TransitProps {
  readonly lineId: string;
  readonly name: string;
  /** `#RRGGBB`: operator colour, data and not a token. */
  readonly color: string;
  readonly mode: string;
}
export interface AreaProps {
  readonly id: string;
  readonly name: string;
}

/** One route of the map's transit, for the legend. */
export interface SceneLine {
  readonly id: string;
  readonly name: string;
  readonly color: string;
  readonly mode: string;
}

export interface MapScene {
  /** `[west, south, east, north]` in degrees. */
  readonly bbox: readonly [number, number, number, number];
  readonly border: FeatureCollection<MultiPolygonGeometry, AreaProps>;
  readonly exclusions: FeatureCollection<MultiPolygonGeometry, AreaProps>;
  readonly stations: FeatureCollection<PointGeometry, StationProps>;
  readonly pois: FeatureCollection<PointGeometry, PoiProps>;
  readonly divisions: FeatureCollection<MultiPolygonGeometry, DivisionProps>;
  readonly transit: FeatureCollection<LineGeometry, TransitProps>;
  readonly metro: FeatureCollection<
    LineGeometry | MultiLineGeometry,
    TransitProps
  >;
  readonly lines: readonly SceneLine[];
  /**
   * The lines that stop at each station, by station id, as positions in
   * `lines`. A station no pattern stops at has none.
   */
  readonly stationLines: ReadonlyMap<string, readonly number[]>;
  /** Counts per layer, for the legend, the toggle and the text summary. */
  readonly counts: {
    readonly stations: number;
    readonly pois: Readonly<Partial<Record<PointCategoryKey, number>>>;
    readonly divisions: Readonly<Record<1 | 2 | 3 | 4, number>>;
    readonly transitLines: number;
    readonly metroLines: number;
    readonly exclusions: number;
  };
}

const COORD_SCALE_BBOX = 1e6;

function hex(color: number): string {
  return `#${color.toString(16).padStart(6, "0").toUpperCase()}`;
}

function ring(packed: readonly number[]): Position[] {
  const xy = unpackToDegrees([...packed]);
  const out: Position[] = [];
  for (let i = 0; i < xy.length; i += 2) out.push([xy[i]!, xy[i + 1]!]);
  const first = out[0];
  const last = out[out.length - 1];
  if (
    first !== undefined && last !== undefined &&
    (first[0] !== last[0] || first[1] !== last[1])
  ) out.push(first);
  return out;
}

function packedMulti(
  polygons: readonly { readonly rings: readonly (readonly number[])[] }[],
): MultiPolygonGeometry {
  return {
    type: "MultiPolygon",
    coordinates: polygons.map((p) => p.rings.map(ring)),
  };
}

function areas(
  items: readonly {
    id: string;
    name: string;
    geometry: MultiPolygonGeometry;
  }[],
): FeatureCollection<MultiPolygonGeometry, AreaProps> {
  return {
    type: "FeatureCollection",
    features: items.map((i) => ({
      type: "Feature",
      id: i.id,
      geometry: i.geometry,
      properties: { id: i.id, name: i.name },
    })),
  };
}

function lineCoords(shape: Float64Array): Position[] {
  const out: Position[] = [];
  for (let i = 0; i < shape.length; i += 2) {
    out.push([shape[i]!, shape[i + 1]!]);
  }
  return out;
}

export interface SceneLayers {
  readonly admin_division_1?: readonly LayerFeature[];
  readonly admin_division_2?: readonly LayerFeature[];
  readonly admin_division_3?: readonly LayerFeature[];
  readonly admin_division_4?: readonly LayerFeature[];
  readonly metro_line?: readonly LayerFeature[];
}

/**
 * Builds the scene. `layers` are the layer files the geo engine read
 * (`MapExtras.layers`); a map without them has no divisions and takes its
 * metro lines from the stop patterns.
 */
export function buildScene(
  index: MapIndex,
  layers: SceneLayers = {},
): MapScene {
  const bundle = index.bundle;
  const [w, s, e, n] = bundle.bbox;

  const stationSet = index.stations;
  const stations: Feature<PointGeometry, StationProps>[] = [];
  for (let i = 0; i < stationSet.count; i++) {
    const id = stationSet.ids[i]!;
    stations.push({
      type: "Feature",
      id,
      geometry: {
        type: "Point",
        coordinates: [stationSet.lon[i]!, stationSet.lat[i]!],
      },
      properties: { id, name: stationSet.names[i]!, state: "default" },
    });
  }

  const poiFeatures: Feature<PointGeometry, PoiProps>[] = [];
  const poiCounts: Partial<Record<PointCategoryKey, number>> = {};
  for (const key of POI_CATEGORY_KEYS) {
    const set = index.categories.get(key);
    if (set === undefined || !set.enabled || set.count === 0) continue;
    poiCounts[key] = set.count;
    for (let i = 0; i < set.count; i++) {
      poiFeatures.push({
        type: "Feature",
        id: set.ids[i]!,
        geometry: { type: "Point", coordinates: [set.lon[i]!, set.lat[i]!] },
        properties: {
          id: set.ids[i]!,
          name: set.names[i] ?? "",
          category: key,
          layerId: `pois:${key}`,
        },
      });
    }
  }

  const divisionCounts = { 1: 0, 2: 0, 3: 0, 4: 0 };
  const divisions: Feature<MultiPolygonGeometry, DivisionProps>[] = [];
  for (const level of [1, 2, 3, 4] as const) {
    const features = layers[`admin_division_${level}`] ?? [];
    for (const f of features) {
      if (f.geometry.type !== "MultiPolygon") continue;
      divisionCounts[level]++;
      divisions.push({
        type: "Feature",
        id: `${level}:${f.id}`,
        geometry: {
          type: "MultiPolygon",
          coordinates: f.geometry.coordinates as MultiPolygonGeometry[
            "coordinates"
          ],
        },
        properties: {
          id: f.id,
          name: f.name ?? "",
          level,
          layerId: `adminDivisions:${level}`,
        },
      });
    }
  }

  const lineList: SceneLine[] = index.lines.map((l) => ({
    id: l.id,
    name: l.name,
    color: hex(l.color),
    mode: l.mode,
  }));
  const transit: Feature<LineGeometry, TransitProps>[] = [];
  const metroFromPatterns: Feature<LineGeometry, TransitProps>[] = [];
  const seen = new Set<string>();
  for (const pattern of index.patterns) {
    const line = index.lines[pattern.line]!;
    const coords = lineCoords(pattern.shape);
    if (coords.length < 2) continue;
    // Both directions of a route share a shape.
    const first = coords[0]!;
    const last = coords[coords.length - 1]!;
    const key = `${line.id}|${coords.length}|${
      [first, last].map((p) => p.join(",")).sort().join("|")
    }`;
    if (seen.has(key)) continue;
    seen.add(key);
    const feature: Feature<LineGeometry, TransitProps> = {
      type: "Feature",
      id: `${line.id}:${transit.length + metroFromPatterns.length}`,
      geometry: { type: "LineString", coordinates: coords },
      properties: {
        lineId: line.id,
        name: line.name,
        color: hex(line.color),
        mode: line.mode,
      },
    };
    (line.mode === "metro" ? metroFromPatterns : transit).push(feature);
  }

  const stationLines = new Map<string, number[]>();
  for (const pattern of index.patterns) {
    pattern.stations.forEach((station, i) => {
      if (!pattern.stops[i]) return;
      const id = stationSet.ids[station];
      if (id === undefined) return;
      const list = stationLines.get(id) ?? [];
      if (!list.includes(pattern.line)) list.push(pattern.line);
      stationLines.set(id, list);
    });
  }

  const metroFile = layers.metro_line ?? [];
  const metro: Feature<LineGeometry | MultiLineGeometry, TransitProps>[] =
    metroFile.length > 0
      ? metroFile.flatMap((f) =>
        f.geometry.type === "MultiLineString"
          ? [{
            type: "Feature" as const,
            id: f.id,
            geometry: {
              type: "MultiLineString" as const,
              coordinates: f.geometry.coordinates as MultiLineGeometry[
                "coordinates"
              ],
            },
            properties: {
              lineId: f.id,
              name: f.name ?? "",
              color: "",
              mode: "metro",
            },
          }]
          : []
      )
      : metroFromPatterns;

  const metroLineIds = new Set(
    metro.map((f) => f.properties.lineId),
  );

  const exclusionItems = bundle.exclusions.map((z) => ({
    id: z.id,
    name: z.name === undefined || z.name < 0 ? "" : index.string(z.name),
    geometry: packedMulti(z.polygons),
  }));

  return {
    bbox: [
      w / COORD_SCALE_BBOX,
      s / COORD_SCALE_BBOX,
      e / COORD_SCALE_BBOX,
      n / COORD_SCALE_BBOX,
    ],
    border: areas([{
      id: "border",
      name: "",
      geometry: packedMulti(bundle.border.polygons),
    }]),
    exclusions: areas(exclusionItems),
    stations: { type: "FeatureCollection", features: stations },
    pois: { type: "FeatureCollection", features: poiFeatures },
    divisions: { type: "FeatureCollection", features: divisions },
    transit: { type: "FeatureCollection", features: transit },
    metro: { type: "FeatureCollection", features: metro },
    lines: lineList,
    stationLines,
    counts: {
      stations: stationSet.count,
      pois: poiCounts,
      divisions: divisionCounts,
      transitLines: new Set(transit.map((f) => f.properties.lineId)).size,
      metroLines: metroLineIds.size,
      exclusions: exclusionItems.length,
    },
  };
}

/** A copy of the station collection with `states` applied. */
export function withStationStates(
  stations: MapScene["stations"],
  states: ReadonlyMap<string, StationState>,
): MapScene["stations"] {
  if (states.size === 0) return stations;
  return {
    type: "FeatureCollection",
    features: stations.features.map((f) => {
      const state = states.get(f.properties.id);
      return state === undefined || state === f.properties.state
        ? f
        : { ...f, properties: { ...f.properties, state } };
    }),
  };
}
