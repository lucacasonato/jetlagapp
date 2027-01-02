// Which layers the game's map shows (04 §5.7). The choice is the player's and
// lives with the game, so the Map tab draws what the Game tab's layer list
// set. It is kept as changes from the defaults: a layer that appears later
// (the elimination, a revealed zone) still starts as its default says.
import {
  defaultVisible,
  type LayerGroup,
  layerGroups,
  type LegendSection,
  legendSections,
  type MapLayerId,
  shownExclusion,
  stalenessTier,
} from "@jetlag/map";
import type { GameMapReady } from "../../views/game-map.ts";

type Listener = () => void;

export class MapLayerChoices {
  #changed: ReadonlyMap<MapLayerId, boolean> = new Map();
  readonly #listeners = new Set<Listener>();

  /** The layers the player switched, on or off. */
  get changed(): ReadonlyMap<MapLayerId, boolean> {
    return this.#changed;
  }

  onChange(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  set(ids: readonly MapLayerId[], on: boolean): void {
    this.#changed = new Map([
      ...this.#changed,
      ...ids.map((id) => [id, on] as const),
    ]);
    for (const listener of [...this.#listeners]) listener();
  }
}

export interface MapLayers {
  readonly groups: readonly LayerGroup[];
  readonly visible: ReadonlySet<MapLayerId>;
}

/** The layer list of the map and which of its layers are on. */
export function mapLayersOf(
  map: GameMapReady | undefined,
  offAtStart: readonly MapLayerId[],
  changed: ReadonlyMap<MapLayerId, boolean>,
): MapLayers {
  const groups = map === undefined ? [] : layerGroups(map.scene, {
    ...map.availability,
    overlays: map.availability.overlays ?? [],
  });
  const visible = new Set<MapLayerId>(
    [...defaultVisible(groups)].filter((id) => !offAtStart.includes(id)),
  );
  for (const [id, on] of changed) {
    if (on) visible.add(id);
    else visible.delete(id);
  }
  return { groups, visible };
}

/** The hider sees the seekers' view while either of its layers is on. */
export function seekersViewOn(visible: ReadonlySet<MapLayerId>): boolean {
  return visible.has("eliminated") || visible.has("candidates");
}

/** What the legend lists: only what the map shows now. */
export function legendOf(
  map: GameMapReady | undefined,
  visible: ReadonlySet<MapLayerId>,
  now: Temporal.Instant,
): readonly LegendSection[] {
  if (map === undefined) return [];
  return legendSections({
    scene: map.scene,
    visible,
    stationStates: new Set(map.elimination?.stationStates.values() ?? []),
    players: map.players.map((p) => ({
      role: p.role,
      group: p.group,
      tier: stalenessTier(p.fixAt, now),
    })),
    zones: map.zones.map((z) => z.variant),
    questions: map.questions.map((q) => ({
      geometry: q.geometry,
      mode: q.mode,
    })),
    eliminated: shownExclusion(map.exclusion, visible).length > 0,
    candidates: (map.elimination?.candidates.length ?? 0) > 0,
  });
}
