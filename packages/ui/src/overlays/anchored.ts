// Keeps a floating element next to its anchor (popover, menu, tooltip). The
// element sits at the top-left of its layer and is moved with a translation,
// so the layer's own size decides the bounds.

import {
  computePosition,
  type Placement,
  type PositionResult,
} from "./position.ts";

export interface TrackOptions {
  readonly anchor: HTMLElement;
  readonly floating: HTMLElement;
  readonly placement: Placement;
  readonly rtl: boolean;
  /** Space between the anchor and the floating element. */
  readonly distance: number;
  /** Space kept between the floating element and the layer edge. */
  readonly clearance: number;
  readonly onPosition: (result: PositionResult) => void;
}

/** Positions now and again whenever anything moves. Returns the stop function. */
export function trackPosition(options: TrackOptions): () => void {
  const { anchor, floating } = options;
  const layer = floating.closest<HTMLElement>("[data-wp-layer]") ??
    floating.offsetParent ?? document.body;

  const update = () => {
    if (!anchor.isConnected) return;
    const bounds = layer.getBoundingClientRect();
    const a = anchor.getBoundingClientRect();
    const result = computePosition({
      anchor: {
        x: a.x - bounds.x,
        y: a.y - bounds.y,
        width: a.width,
        height: a.height,
      },
      floating: { width: floating.offsetWidth, height: floating.offsetHeight },
      bounds: { x: 0, y: 0, width: bounds.width, height: bounds.height },
      placement: options.placement,
      rtl: options.rtl,
      gap: options.distance,
      margin: options.clearance,
    });
    options.onPosition(result);
  };

  update();
  const observer = new ResizeObserver(update);
  observer.observe(anchor);
  observer.observe(floating);
  observer.observe(layer);
  // The anchor can move with a scrolling parent.
  globalThis.addEventListener("scroll", update, true);
  globalThis.addEventListener("resize", update);
  return () => {
    observer.disconnect();
    globalThis.removeEventListener("scroll", update, true);
    globalThis.removeEventListener("resize", update);
  };
}

/** A length in CSS pixels, for a custom property that carries a measured value. */
export function pixels(value: number): string {
  return `${value}px`;
}
