// Keeps a floating element next to its anchor (popover, menu, tooltip). The
// element sits at the top-left of its layer and is moved with a translation,
// so the layer's own size, less its padding (the safe area), decides the
// bounds.

import {
  type Box,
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
  /** Called with the floating box's place and the anchor's box, both in the layer's space. */
  readonly onPosition: (result: PositionResult, anchor: Box) => void;
}

/** Positions now and again whenever anything moves. Returns the stop function. */
export function trackPosition(options: TrackOptions): () => void {
  const { anchor, floating } = options;
  const layer = floating.closest<HTMLElement>("[data-wp-layer]") ??
    floating.offsetParent ?? document.body;

  const update = () => {
    if (!anchor.isConnected) return;
    const bounds = layer.getBoundingClientRect();
    const style = getComputedStyle(layer);
    const top = Number.parseFloat(style.paddingTop) || 0;
    const bottom = Number.parseFloat(style.paddingBottom) || 0;
    const left = Number.parseFloat(style.paddingLeft) || 0;
    const right = Number.parseFloat(style.paddingRight) || 0;
    const a = anchor.getBoundingClientRect();
    const target: Box = {
      x: a.x - bounds.x,
      y: a.y - bounds.y,
      width: a.width,
      height: a.height,
    };
    const result = computePosition({
      anchor: target,
      floating: { width: floating.offsetWidth, height: floating.offsetHeight },
      // The layer's padding is the safe area: floating boxes stay inside it.
      bounds: {
        x: left,
        y: top,
        width: bounds.width - left - right,
        height: bounds.height - top - bottom,
      },
      placement: options.placement,
      rtl: options.rtl,
      gap: options.distance,
      margin: options.clearance,
    });
    options.onPosition(result, target);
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
