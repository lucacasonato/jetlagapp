// What a tap on a station or a place shows (04 §5.7): its name, its kind,
// how far it is and, for a station, the lines that stop there. Pure data from
// the scene; the words come from the message catalog under `maps.feature.*`.
import { geodesicDistanceM } from "@jetlag/geo";
import type { PointCategoryKey } from "@jetlag/geo/format";
import type { MapScene, Position, SceneLine } from "./scene.ts";
import type { ZoneInput } from "./zones.ts";

/**
 * Where distances are measured from: the player when their location is on,
 * else the centre of the hiding zone they can see (their own first, then a
 * revealed one), else nowhere.
 */
export function distanceOrigin(
  own: Position | undefined,
  zones: readonly ZoneInput[],
): DistanceOrigin | undefined {
  if (own !== undefined) return { from: "you", position: own };
  const zone = zones.find((z) => z.variant === "own") ??
    zones.find((z) => z.variant === "revealed");
  return zone === undefined
    ? undefined
    : { from: "zone", position: zone.center };
}

/** Where the distance is measured from. */
export interface DistanceOrigin {
  /** `you`: this device's position; `zone`: the centre of the hiding zone. */
  readonly from: "you" | "zone";
  readonly position: Position;
}

interface Common {
  readonly id: string;
  /** Empty when the map data has no name for it. */
  readonly name: string;
  readonly position: Position;
  /** Metres, as the crow flies, and from where. Absent without an origin. */
  readonly distance?: {
    readonly metres: number;
    readonly from: "you" | "zone";
  };
}

export interface StationDetails extends Common {
  readonly kind: "station";
  /** The lines that stop here, by mode then name. */
  readonly lines: readonly SceneLine[];
  /** The modes of those lines, each once, in the order of `lines`. */
  readonly modes: readonly string[];
}

export interface PlaceDetails extends Common {
  readonly kind: "poi";
  readonly category: PointCategoryKey;
}

export type FeatureDetails = StationDetails | PlaceDetails;

/**
 * The details of the station or place `id`, or `undefined` when the scene
 * has none by that id.
 */
export function featureDetails(
  scene: MapScene,
  hit: { readonly kind: "station" | "poi"; readonly id: string },
  origin?: DistanceOrigin,
): FeatureDetails | undefined {
  const distance = (position: Position) =>
    origin === undefined ? {} : {
      distance: {
        metres: geodesicDistanceM(
          { lon: origin.position[0], lat: origin.position[1] },
          { lon: position[0], lat: position[1] },
        ),
        from: origin.from,
      },
    };
  if (hit.kind === "station") {
    const feature = scene.stations.features.find((f) =>
      f.properties.id === hit.id
    );
    if (feature === undefined) return undefined;
    const position = feature.geometry.coordinates;
    const lines = (scene.stationLines.get(hit.id) ?? [])
      .map((i) => scene.lines[i])
      .filter((l): l is SceneLine => l !== undefined)
      .sort((a, b) =>
        a.mode === b.mode
          ? a.name.localeCompare(b.name, undefined, { numeric: true })
          : a.mode.localeCompare(b.mode)
      );
    return {
      kind: "station",
      id: hit.id,
      name: feature.properties.name,
      position,
      ...distance(position),
      lines,
      modes: [...new Set(lines.map((l) => l.mode))],
    };
  }
  const feature = scene.pois.features.find((f) => f.properties.id === hit.id);
  if (feature === undefined) return undefined;
  const position = feature.geometry.coordinates;
  return {
    kind: "poi",
    id: hit.id,
    name: feature.properties.name,
    category: feature.properties.category,
    position,
    ...distance(position),
  };
}
