// The per-station feature index (02 §2.4 `feature_index`, §2.5): for each
// station the distance to the nearest feature of every fixed line and area
// layer, the features of the polygon layers within `NEAR_RADIUS_M` with a
// signed distance, and the elevation at the station and the extremes of
// abs(elevation) over the disk of each supported radius.
import {
  FIXED_LAYER_KEYS,
  type LayerKey,
  METRO_LAYER_PREFIX,
  NEAR_LAYER_KEYS,
  type NearLayerKey,
} from "@jetlag/geo/format";
import type { LayerFileKey } from "@jetlag/geo/format";
import { compareStableIds } from "@jetlag/geo";
import type { LayerRow } from "../tools.ts";
import { DemSampler } from "./elevation.ts";
import { AreaLayerIndex, LineLayerIndex } from "./layers.ts";

/** Radii of the elevation index (m): 1/4 mi, 500 m, 1/2 mi, 1 km (02 §2.5, the unit sets). */
export const ELEV_RADII_M = [402.336, 500, 804.672, 1000];

/** `R_MAX` of the spec: the zone radius of the largest game size (02 §2.5). */
export const NEAR_RADIUS_M = 1_500;

/** Fixed layers that are lines. The others (`body_of_water`) are areas. Metro lines are lines, too. */
const LINE_LAYERS: readonly LayerKey[] = [
  "coastline",
  "international_border",
  "admin_border_1",
  "admin_border_2",
  "high_speed_line",
];

export interface StationPosition {
  lonE6: number;
  latE6: number;
}

/** Per station; `feature` is "" and `dCm` -1 where the layer has no feature. */
export interface NearestColumns {
  dCm: number[];
  feature: string[];
}

/** CSR table: the entries of station `i` are `start[i]` up to `start[i + 1]`. */
export interface NearColumns {
  start: number[];
  feature: string[];
  dCm: number[];
}

export interface StationIndex {
  /** The fixed layers, then `metro_line:<lineId>` for each line of the metro line layer. */
  nearest: Record<string, NearestColumns>;
  near: Record<NearLayerKey, NearColumns>;
  elev: {
    radiiM: number[];
    centerDm: number[];
    minAbsDm: number[][];
    maxAbsDm: number[][];
  };
}

export interface StationIndexArgs {
  stations: readonly StationPosition[];
  /** Layer files of this build that exist. */
  layerFiles: Partial<Record<LayerFileKey, string>>;
  /** The DEM archive; null: sea level everywhere. */
  demArchive: Uint8Array | null;
  readLayer: (path: string) => Promise<LayerRow[]>;
  progress?: (code: string, count?: number) => void;
}

const deci = (m: number) => Math.round(m * 10);

export async function buildStationIndex(
  args: StationIndexArgs,
): Promise<StationIndex> {
  const { stations, layerFiles, readLayer } = args;
  const progress = args.progress ?? (() => {});
  const points = stations.map((s) => ({
    lon: s.lonE6 / 1e6,
    lat: s.latE6 / 1e6,
  }));
  const rows = async (layer: LayerFileKey): Promise<LayerRow[]> => {
    const path = layerFiles[layer];
    return path === undefined ? [] : await readLayer(path);
  };

  const nearest: Record<string, NearestColumns> = {};
  for (const key of FIXED_LAYER_KEYS) {
    const features = await rows(key);
    const cols: NearestColumns = { dCm: [], feature: [] };
    if (LINE_LAYERS.includes(key)) {
      const layer = new LineLayerIndex(features);
      for (const p of points) {
        const hit = layer.nearest(p);
        cols.dCm.push(hit?.distanceCm ?? -1);
        cols.feature.push(hit?.id ?? "");
      }
    } else {
      const layer = new AreaLayerIndex(features);
      for (const p of points) {
        const hit = layer.distance(p);
        cols.dCm.push(hit?.distanceCm ?? -1);
        cols.feature.push(hit?.id ?? "");
      }
    }
    nearest[key] = cols;
    progress(`layers.index.${key}`, features.length);
  }

  // One entry per metro line: the distance to that line alone.
  const metro = (await rows("metro_line")).toSorted((a, b) =>
    compareStableIds(a.id, b.id)
  );
  for (const line of metro) {
    const layer = new LineLayerIndex([line]);
    const cols: NearestColumns = { dCm: [], feature: [] };
    for (const p of points) {
      const hit = layer.nearest(p);
      cols.dCm.push(hit?.distanceCm ?? -1);
      cols.feature.push(hit?.id ?? "");
    }
    nearest[`${METRO_LAYER_PREFIX}${line.id}`] = cols;
  }
  progress("layers.index.metro_line", metro.length);

  const near = {} as Record<NearLayerKey, NearColumns>;
  for (const key of NEAR_LAYER_KEYS) {
    const layer = new AreaLayerIndex(await rows(key));
    const cols: NearColumns = { start: [0], feature: [], dCm: [] };
    for (const p of points) {
      for (const hit of layer.near(p, NEAR_RADIUS_M)) {
        cols.feature.push(hit.id);
        cols.dCm.push(hit.distanceCm);
      }
      cols.start.push(cols.feature.length);
    }
    near[key] = cols;
    progress(`layers.index.${key}`, cols.feature.length);
  }

  const elev: StationIndex["elev"] = {
    radiiM: ELEV_RADII_M,
    centerDm: [],
    minAbsDm: ELEV_RADII_M.map(() => []),
    maxAbsDm: ELEV_RADII_M.map(() => []),
  };
  const sampler = args.demArchive === null
    ? null
    : await DemSampler.open(args.demArchive);
  for (const p of points) {
    const e = sampler ? await sampler.disk(p.lon, p.lat, ELEV_RADII_M) : {
      center: 0,
      minAbs: ELEV_RADII_M.map(() => 0),
      maxAbs: ELEV_RADII_M.map(() => 0),
    };
    elev.centerDm.push(deci(e.center));
    // Rounded outwards: the bounds stay bounds.
    ELEV_RADII_M.forEach((_, k) => {
      elev.minAbsDm[k]!.push(Math.floor(e.minAbs[k]! * 10));
      elev.maxAbsDm[k]!.push(Math.ceil(e.maxAbs[k]! * 10));
    });
  }
  progress("layers.index.elevation", points.length);

  return { nearest, near, elev };
}
