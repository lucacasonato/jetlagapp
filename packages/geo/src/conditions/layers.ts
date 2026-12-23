// Distances to map layers, for the conditions and for the seekers' composer
// (02 §5.5: the effect conditions that the seekers satisfy when asking).

import { type LonLat } from "../geodesic.ts";
import { AreaLayer } from "../answer/prepared.ts";
import { POINT_CATEGORY_KEYS, type PointCategoryKey } from "../format/index.ts";
import { prepareConditions } from "./prepared.ts";
import type { ConditionMap } from "./types.ts";

const POINT_KEYS: ReadonlySet<string> = new Set(POINT_CATEGORY_KEYS);

export type LayerHit = {
  readonly id: string;
  readonly name: string | null;
  /** Whole centimetres; 0 inside an area. */
  readonly distanceCm: number;
};

/**
 * The nearest feature of a point category (airport, post office, museum,
 * bridge, any transit stop, ...) or of the body-of-water layer. Null when the
 * layer has no feature. Throws `RangeError` for a layer this does not cover.
 */
export function nearestOfLayer(
  map: ConditionMap,
  layer: string,
  p: LonLat,
): LayerHit | null {
  const prep = prepareConditions(map);
  if (POINT_KEYS.has(layer)) {
    const set = prep.answer.index.categories.get(layer as PointCategoryKey);
    if (set === undefined || set.count === 0) return null;
    const hit = set.index.nearest(p, 1)[0];
    if (hit === undefined) return null;
    return {
      id: hit.id,
      name: set.names[hit.index] ?? null,
      distanceCm: hit.distanceCm,
    };
  }
  if (layer === "body_of_water") {
    const hit = prep.answer.area("body_of_water").distance(p);
    return hit === null
      ? null
      : { id: hit.id, name: hit.name, distanceCm: hit.distanceCm };
  }
  throw new RangeError(`layer not supported: ${layer}`);
}

/** Whether the map has a street layer to measure to. */
export function hasStreetLayer(map: ConditionMap): boolean {
  return prepareConditions(map).streets !== null;
}

/**
 * The nearest named street (a way with a curated name), for Grass-Toucher.
 * Null when the map has no named street. Throws `RangeError` without a street
 * layer; check `hasStreetLayer` first.
 */
export function nearestNamedStreet(
  map: ConditionMap,
  p: LonLat,
): LayerHit | null {
  const streets = prepareConditions(map).streets;
  if (streets === null) throw new RangeError("the map has no street layer");
  const hit = streets.nearest(p);
  if (hit === null) return null;
  const way = map.streets?.find((w) => w.id === hit.id);
  return { id: hit.id, name: way?.name ?? null, distanceCm: hit.distanceCm };
}

const countries = new WeakMap<ConditionMap, Map<string, AreaLayer>>();

/**
 * Distance from `p` to the nearest point of one country polygon of the
 * unclipped `world_countries` layer (Distant Cuisine); 0 inside. Null when
 * the layer has no country with this id.
 */
export function distanceToCountryCm(
  map: ConditionMap,
  countryId: string,
  p: LonLat,
): number | null {
  let byId = countries.get(map);
  if (byId === undefined) {
    byId = new Map();
    countries.set(map, byId);
  }
  let layer = byId.get(countryId);
  if (layer === undefined) {
    const features = (map.layers.world_countries ?? []).filter((f) =>
      f.id === countryId
    );
    layer = new AreaLayer(features);
    byId.set(countryId, layer);
  }
  return layer.distance(p)?.distanceCm ?? null;
}
