import type { PaddingSides } from "@jetlag/map";

// The part of a map that its overlays cover (the control column, a chip or a
// button at the top, the credits and the scale bar at the bottom, a tab bar
// the map runs on under), as a band on each side. A fit frames the game area
// in what is left, so nothing on it sits under them.

/** A box in pixels, edges from the same origin. */
export interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export const NO_INSETS: PaddingSides = { top: 0, right: 0, bottom: 0, left: 0 };

/**
 * How far in from each edge of `view` the `overlays` reach. Each overlay is
 * given to the side where it takes the least of the map: a tall column at
 * the end takes a band at the end, a wide bar at the bottom one at the
 * bottom, a button in a corner the side of the shorter band. Overlays outside
 * the view count for nothing.
 */
export function overlayInsets(
  view: Box,
  overlays: Iterable<Box>,
): PaddingSides {
  const width = view.right - view.left;
  const height = view.bottom - view.top;
  const insets = { ...NO_INSETS };
  if (width <= 0 || height <= 0) return insets;
  for (const o of overlays) {
    const left = Math.max(o.left, view.left);
    const right = Math.min(o.right, view.right);
    const top = Math.max(o.top, view.top);
    const bottom = Math.min(o.bottom, view.bottom);
    if (right <= left || bottom <= top) continue;
    const bands: [keyof PaddingSides, number, number][] = [
      ["top", bottom - view.top, width],
      ["bottom", view.bottom - top, width],
      ["left", right - view.left, height],
      ["right", view.right - left, height],
    ];
    let best = bands[0]!;
    for (const band of bands) {
      if (band[1] * band[2] < best[1] * best[2]) best = band;
    }
    const [side, depth] = best;
    insets[side] = Math.max(insets[side], Math.ceil(depth));
  }
  return insets;
}

export function sameInsets(a: PaddingSides, b: PaddingSides): boolean {
  return a.top === b.top && a.right === b.right && a.bottom === b.bottom &&
    a.left === b.left;
}
