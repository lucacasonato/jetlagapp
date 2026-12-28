// What the layer toggle and the legend list: the layers a map has, in groups,
// with how many features each holds. A layer with nothing in it is not listed.
// The names players read come from the message catalog under `maps.layer.*`
// (`layerMessageKey`); nothing here is text.

import type { PointCategoryKey } from "@jetlag/geo/format";
import {
  DIVISION_LEVELS,
  type MapLayerId,
  OVERLAY_LAYER_IDS,
  PLAYER_LAYER_IDS,
  POI_LAYER_IDS,
  ZONE_LAYER_IDS,
} from "./layers.ts";
import type { PlayerGroup } from "./players.ts";
import type { MapScene } from "./scene.ts";
import { POI_CATEGORY_KEYS } from "./shapes.ts";
import type { ZoneVariant } from "./zones.ts";

export const LAYER_GROUP_IDS = [
  "stations",
  "players",
  "zones",
  "transit",
  "pois",
  "adminDivisions",
  "boundaries",
  "questions",
  "notes",
] as const;
export type LayerGroupId = (typeof LAYER_GROUP_IDS)[number];

export interface LayerItem {
  readonly id: MapLayerId;
  /** Features in it, when the map knows (not for players and zones). */
  readonly count?: number | undefined;
}

export interface LayerGroup {
  readonly id: LayerGroupId;
  readonly items: readonly LayerItem[];
}

/** What the screen has to show besides the map version's own data. */
export interface LayerAvailability {
  /** Player groups the viewer may see (D6). */
  readonly players: readonly PlayerGroup[];
  /** Zone variants the viewer may see (D6). */
  readonly zones: readonly ZoneVariant[];
  /** The question overlays the screen puts on the map (DS-10b), if any. */
  readonly overlays?: readonly (typeof OVERLAY_LAYER_IDS)[number][] | undefined;
  /** The seekers' annotations (DS-24). Seekers only (D6). */
  readonly annotations?: boolean | undefined;
}

const ZONE_LAYER_OF: Readonly<Record<ZoneVariant, MapLayerId>> = {
  own: "hider:zone",
  preview: "hider:candidates",
  revealed: "revealed",
};

/** The message key of a layer's name: `pois:museum` is `maps.layer.pois.museum`. */
export function layerMessageKey(id: MapLayerId): string {
  const [head, tail] = id.split(":") as [string, string | undefined];
  if (tail === undefined) return `maps.layer.${head}`;
  const rest = head === "adminDivisions" ? `level${tail}` : tail;
  return `maps.layer.${head}.${rest}`;
}

/** The layers of `scene` and of what the viewer may see, in toggle order. */
export function layerGroups(
  scene: MapScene,
  available: LayerAvailability,
): readonly LayerGroup[] {
  const groups: LayerGroup[] = [];
  const add = (id: LayerGroupId, items: LayerItem[]) => {
    if (items.length > 0) groups.push({ id, items });
  };
  const c = scene.counts;

  add(
    "stations",
    c.stations > 0 ? [{ id: "stations", count: c.stations }] : [],
  );

  add(
    "players",
    PLAYER_LAYER_IDS.filter((id) =>
      available.players.some((group) => id === `players:${group}`)
    ).map((id) => ({ id })),
  );

  add(
    "zones",
    available.zones.map((variant) => ({ id: ZONE_LAYER_OF[variant] })),
  );

  const transit: LayerItem[] = [];
  if (c.transitLines > 0) {
    transit.push({ id: "transitLines", count: c.transitLines });
  }
  if (c.metroLines > 0) transit.push({ id: "metroLines", count: c.metroLines });
  add("transit", transit);

  add(
    "pois",
    POI_CATEGORY_KEYS.flatMap((key: PointCategoryKey): LayerItem[] => {
      const count = c.pois[key];
      return count === undefined || count === 0
        ? []
        : [{ id: `pois:${key}`, count }];
    }),
  );

  add(
    "adminDivisions",
    DIVISION_LEVELS.flatMap((level): LayerItem[] =>
      c.divisions[level] > 0
        ? [{ id: `adminDivisions:${level}`, count: c.divisions[level] }]
        : []
    ),
  );

  const boundaries: LayerItem[] = [{ id: "border" }];
  if (c.exclusions > 0) {
    boundaries.push({ id: "exclusions", count: c.exclusions });
  }
  add("boundaries", boundaries);

  add(
    "questions",
    OVERLAY_LAYER_IDS.filter((id) => available.overlays?.includes(id) ?? false)
      .map((id) => ({ id })),
  );

  add("notes", available.annotations === true ? [{ id: "annotations" }] : []);

  return groups;
}

/** On at the start: game layers on, POIs and divisions off until asked for (02 §7.3). */
export function defaultVisible(
  groups: readonly LayerGroup[],
): ReadonlySet<MapLayerId> {
  const off = new Set<MapLayerId>([...POI_LAYER_IDS]);
  const on = new Set<MapLayerId>();
  for (const group of groups) {
    if (group.id === "adminDivisions") continue;
    for (const item of group.items) if (!off.has(item.id)) on.add(item.id);
  }
  return on;
}

/** Zone layers in the order the surface draws them. */
export const ZONE_LAYERS = ZONE_LAYER_IDS;
