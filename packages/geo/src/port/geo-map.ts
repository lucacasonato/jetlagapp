// A map version as the geo engine reads it: the decoded bundle, the layer,
// street and DEM files, the prepared indexes and the layers that can be
// answered from. The server loads it from the object store and the client
// from the offline pack, through the same function (05 §2.5.3).
import { MAP_LAYER_IDS, type MapLayerId, QUESTIONS } from "@jetlag/rules";
import {
  type LayerFileKey,
  layerStates,
  POINT_CATEGORY_KEYS,
} from "../format/index.ts";
import { prepareAnswerMap, type PreparedMap } from "../answer/index.ts";
import type { AnswerMap, Dem } from "../answer/index.ts";
import type { ConditionMap } from "../conditions/index.ts";
import type { MapExtras } from "../files/index.ts";

/** Throws when asked for elevation without a DEM. `layerAvailable` stops it first. */
const NO_DEM: Dem = {
  elevationM() {
    throw new Error("geo: elevation is unavailable on this map version");
  },
};

/** The map layers that come from a layer file, by catalog layer id. */
const LAYER_FILE_LAYERS: Partial<Record<MapLayerId, LayerFileKey>> = {
  high_speed_line: "high_speed_line",
  body_of_water: "body_of_water",
  coastline: "coastline",
  international_border: "international_border",
  admin_border_1: "admin_border_1",
  admin_border_2: "admin_border_2",
  admin_division_1: "admin_division_1",
  admin_division_2: "admin_division_2",
  admin_division_3: "admin_division_3",
  admin_division_4: "admin_division_4",
  landmass: "landmass",
  metro_line: "metro_line",
};

const POINT_LAYERS: ReadonlySet<string> = new Set(POINT_CATEGORY_KEYS);

/** One map version, loaded. Read-only and shared. */
export interface GeoMap {
  readonly mapVersionId: string;
  readonly geoAlgoVersion: string;
  readonly map: ConditionMap;
  readonly prepared: PreparedMap;
  /** Layers the engine can answer from on this version. */
  readonly layers: ReadonlySet<MapLayerId>;
  /** Estimated memory, for the budget. */
  readonly bytes: number;
}

/**
 * The layers the engine can answer from on this version.
 *
 * What the questions need from each layer is the bundle's own report
 * (`layerStates`, MAP-05): a layer is available unless it is `disabled`, so a
 * layer with no features answers null rather than being unavailable. The data
 * that cannot be empty must still be loaded: the street file and the DEM
 * always, a layer file unless the layer is `alwaysNull` (an absent file reads
 * as no features). A layer that no question needs has no state; it follows the
 * category flag, as before.
 */
function availableLayers(map: ConditionMap): Set<MapLayerId> {
  const { bundle } = map;
  const enabled = new Set(
    bundle.categories.filter((c) => c.enabled).map((c) => c.key as string),
  );
  const states = layerStates(bundle.questionAvailability, QUESTIONS);
  const out = new Set<MapLayerId>();
  for (const layer of MAP_LAYER_IDS) {
    const state = states.get(layer)?.state;
    const declared = state !== undefined
      ? state !== "disabled"
      // Curated but empty counts as available (01 §4.1).
      : layer === "patterns"
      ? bundle.patterns.line.length > 0
      : enabled.has(layer);
    let ok: boolean;
    if (layer === "patterns" || POINT_LAYERS.has(layer)) {
      ok = declared;
    } else if (layer === "street") {
      ok = declared && map.streets !== undefined;
    } else if (layer === "elevation") {
      ok = declared && map.dem !== NO_DEM;
    } else {
      const file = LAYER_FILE_LAYERS[layer];
      ok = file !== undefined && declared &&
        (state === "alwaysNull" || map.layers[file] !== undefined);
    }
    if (ok) out.add(layer);
  }
  return out;
}

/** Builds a `GeoMap` from a decoded bundle and its extras. */
export function buildGeoMap(
  bundle: AnswerMap["bundle"],
  extras: MapExtras,
  bytes: number,
): GeoMap {
  const map: ConditionMap = {
    bundle,
    layers: extras.layers,
    ...(extras.streets === undefined ? {} : { streets: extras.streets }),
    dem: extras.dem ?? NO_DEM,
  };
  return {
    mapVersionId: bundle.mapVersionId,
    geoAlgoVersion: bundle.geoAlgoVersion,
    map,
    prepared: prepareAnswerMap(map),
    layers: availableLayers(map),
    bytes,
  };
}
