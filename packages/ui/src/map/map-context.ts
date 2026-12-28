import { getContext, setContext } from "svelte";
import type { MapScene, MapSurface } from "@jetlag/map";

// What a `MapView` gives the components drawn inside it (`children`): its
// surface, once MapLibre has made it, and its scene. The annotation layer
// draws through this; other children only report presses.

export interface MapViewContext {
  /** The surface, or `undefined` while the map loads or failed. Reactive. */
  readonly surface: MapSurface | undefined;
  readonly scene: MapScene;
  /**
   * How much of the bottom of the map a child covers (the annotation bar), in
   * pixels. The map's other overlays move up by it (`--map-overlay-bottom`).
   * `crowded`: it is tall (a selection or a hint is open), so the credits
   * fold into their button.
   */
  setBottomInset(pixels: number, crowded: boolean): void;
  /** See `setBottomInset`. Reactive. */
  readonly bottomCrowded: boolean;
}

const KEY = Symbol("jetlag.mapView");

export function setMapViewContext(value: MapViewContext): void {
  setContext(KEY, value);
}

/** The enclosing map view, or `undefined` outside one. */
export function getMapViewContext(): MapViewContext | undefined {
  return getContext<MapViewContext | undefined>(KEY);
}
