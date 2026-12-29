// Paging of the media viewer, as plain functions (04 §5.3 MediaViewer): a
// horizontal swipe moves the pictures with the finger and settles on the next
// or previous one, and the dots show where in the set the viewer is. Sides
// are physical here (left and right of the screen). The component maps them
// to previous and next, which swap in right-to-left text.

/** The side of the screen a neighbour is on, as the step that reveals it. */
export type Side = -1 | 0 | 1;

/** A swipe closes the gap when it went this share of the width... */
export const PAGE_FRACTION = 0.25;
/** ...or at least this many pixels on a narrow stage. */
export const PAGE_MIN_DISTANCE = 60;
/** A flick: pixels per millisecond. */
export const PAGE_FLICK_SPEED = 0.5;
/** A flick must also have gone this far. */
export const PAGE_FLICK_MIN_DISTANCE = 16;
/** How much of a drag past the end of the set follows the finger. */
const RESISTANCE = 0.55;

export function pageDistance(width: number): number {
  return Math.max(PAGE_MIN_DISTANCE, width * PAGE_FRACTION);
}

/**
 * Where the pictures are for a finger `dx` from where it landed. With a
 * neighbour on that side they follow it. Past the end of the set they follow
 * with growing resistance and never more than `width`, the way a scroll view
 * rubber-bands.
 */
export function pageOffset(
  dx: number,
  width: number,
  hasLeft: boolean,
  hasRight: boolean,
): number {
  const free = dx > 0 ? hasLeft : dx < 0 ? hasRight : true;
  if (free || width <= 0) return dx;
  const pull = Math.abs(dx);
  const eased = (1 - 1 / ((pull * RESISTANCE) / width + 1)) * width;
  return Math.sign(dx) * eased;
}

/**
 * Which neighbour a swipe that ended `dx` from where it landed, at `velocity`
 * pixels per millisecond (see `speed`), settles on: -1 the one on the left,
 * 1 the one on the right, 0 none (it springs back). It goes the way the
 * finger went, far enough or fast enough, and never to a side that has no
 * neighbour.
 */
export function pageOutcome(
  dx: number,
  velocity: number,
  width: number,
  hasLeft: boolean,
  hasRight: boolean,
): Side {
  const side: Side = dx > 0 ? -1 : dx < 0 ? 1 : 0;
  if (side === 0) return 0;
  if (side === -1 ? !hasLeft : !hasRight) return 0;
  const far = Math.abs(dx) >= pageDistance(width);
  const flicked = Math.abs(velocity) >= PAGE_FLICK_SPEED &&
    Math.sign(velocity) === Math.sign(dx) &&
    Math.abs(dx) >= PAGE_FLICK_MIN_DISTANCE;
  return far || flicked ? side : 0;
}

/**
 * Where the pictures rest once they have settled on `side`: the neighbour
 * on the left comes in by moving everything right.
 */
export function pageRest(side: Side, width: number): number {
  return side === 0 ? 0 : -side * width;
}

export interface Dot {
  /** The item it stands for. */
  readonly index: number;
  readonly active: boolean;
  /** 1 for a full dot, less for the ones that say there are more. */
  readonly scale: number;
}

/** How many dots show at most. */
export const DOTS = 5;

/**
 * The dots under the picture. A short set has a dot for each item. A long one
 * shows `DOTS` of them around the current item, and the outermost dot of a
 * side that has more beyond it is small, the next one a little smaller than
 * full, as Instagram and WhatsApp draw them.
 */
export function dots(index: number, total: number): Dot[] {
  if (total <= 0) return [];
  const current = Math.min(Math.max(index, 0), total - 1);
  const shown = Math.min(DOTS, total);
  const start = Math.min(
    Math.max(current - Math.floor(shown / 2), 0),
    total - shown,
  );
  const out: Dot[] = [];
  for (let at = 0; at < shown; at++) {
    const item = start + at;
    const moreBefore = start > 0;
    const moreAfter = start + shown < total;
    let scale = 1;
    if (total > DOTS) {
      if ((moreBefore && at === 0) || (moreAfter && at === shown - 1)) {
        scale = 0.5;
      } else if ((moreBefore && at === 1) || (moreAfter && at === shown - 2)) {
        scale = 0.75;
      }
    }
    out.push({ index: item, active: item === current, scale });
  }
  return out;
}
