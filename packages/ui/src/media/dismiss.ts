// Swipe to dismiss for the media viewer, as plain functions (04 §5.3
// MediaViewer). A vertical drag moves the picture with the finger and
// scales it a little while the backdrop and the bars fade; on release it
// either goes (to its thumbnail, if one is known) or springs back. The
// component owns the pointers and the animation, this file the decisions.

import type { Box } from "./zoom.ts";

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Where the picture is: its offset from rest, and its scale. */
export interface Placement {
  readonly x: number;
  readonly y: number;
  readonly scale: number;
}

/** What a drag shows. Opacities run from 1 (at rest) to 0. */
export interface DragLook extends Placement {
  /** The picture itself. */
  readonly media: number;
  /** The black behind it. */
  readonly backdrop: number;
  /** The bars, arrows and caption. */
  readonly chrome: number;
}

export const REST: Placement = { x: 0, y: 0, scale: 1 };

/** How far a finger moves before the drag is vertical or horizontal. */
export const SLOP = 10;
/** The picture shrinks to this much of its size at the end of a drag. */
export const MIN_DRAG_SCALE = 0.75;
/** A flick: pixels per millisecond. */
export const FLICK_SPEED = 0.6;
/** A flick must also have gone this far, so a twitch never closes it. */
export const FLICK_MIN_DISTANCE = 24;
/** The window of the last movement that speed is measured over. */
export const SPEED_WINDOW_MS = 100;
/** Fewer milliseconds than this are too little to call a speed. */
export const SPEED_MIN_SPAN_MS = 12;

export type Axis = "none" | "vertical" | "horizontal";

/**
 * Which way a drag from its start has gone. It stays `none` inside the slop,
 * so a tap or a wobble claims nothing. A vertical drag is the viewer's; a
 * horizontal one is left to whatever moves between items.
 */
export function lockAxis(dx: number, dy: number, slop: number = SLOP): Axis {
  if (Math.hypot(dx, dy) < slop) return "none";
  return Math.abs(dy) > Math.abs(dx) ? "vertical" : "horizontal";
}

/** How far a drag must go to close the viewer, for a stage this tall. */
export function dismissDistance(height: number): number {
  return Math.max(80, Math.min(160, height * 0.15));
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/**
 * The picture, backdrop and bars for a finger at offset `dx`, `dy` from where
 * it landed. The picture follows the finger on both axes. The backdrop fades
 * out over half the height. The bars are hidden for the whole drag, so
 * the picture never slides under them (they come back if it springs back).
 * With `calm` (reduced motion) the picture does not
 * change size.
 */
export function dragLook(
  dx: number,
  dy: number,
  height: number,
  calm = false,
): DragLook {
  const progress = height > 0 ? clamp01(Math.abs(dy) / (height / 2)) : 0;
  return {
    x: dx,
    y: dy,
    scale: calm ? 1 : 1 - (1 - MIN_DRAG_SCALE) * progress,
    media: 1,
    backdrop: 1 - progress,
    chrome: 0,
  };
}

export interface Sample {
  /** The position along the axis that is measured. */
  readonly p: number;
  /** Milliseconds, from any clock. */
  readonly t: number;
}

/**
 * Speed along one axis in pixels per millisecond (down and right positive)
 * over the last
 * `SPEED_WINDOW_MS` of the samples. 0 when the samples span too little time
 * to say.
 */
export function speed(samples: readonly Sample[]): number {
  const last = samples.at(-1);
  if (last === undefined) return 0;
  const first = samples.find((sample) => last.t - sample.t <= SPEED_WINDOW_MS);
  if (first === undefined) return 0;
  const span = last.t - first.t;
  return span < SPEED_MIN_SPAN_MS ? 0 : (last.p - first.p) / span;
}

export type Outcome = "dismiss" | "restore";

/**
 * Whether a drag that ended `dy` from where it started, moving at `velocity`
 * (see `speed`), closes the viewer: it went far enough, or it was flicked in
 * the direction it was dragged. A drag that was turned back does not close.
 */
export function release(dy: number, velocity: number, height: number): Outcome {
  const far = Math.abs(dy) >= dismissDistance(height);
  const flicked = Math.abs(velocity) >= FLICK_SPEED &&
    Math.sign(velocity) === Math.sign(dy) &&
    Math.abs(dy) >= FLICK_MIN_DISTANCE;
  return far || flicked ? "dismiss" : "restore";
}

/** The look of a picture put back at rest. */
export const AT_REST: DragLook = { ...REST, media: 1, backdrop: 1, chrome: 1 };

/**
 * Where the picture goes to land on its thumbnail. `media` is its box on
 * screen now, drawn at `current`. The result is the placement that covers the
 * thumbnail, or `undefined` when there is none to go to (unknown, empty, or
 * scrolled out of `viewport`), and the picture fades out where it is.
 */
export function flightTo(
  media: Rect,
  current: Placement,
  thumb: Rect | undefined,
  viewport: Box,
): Placement | undefined {
  if (thumb === undefined || thumb.width <= 0 || thumb.height <= 0) {
    return undefined;
  }
  const visible = thumb.x < viewport.width && thumb.x + thumb.width > 0 &&
    thumb.y < viewport.height && thumb.y + thumb.height > 0;
  if (!visible || media.width <= 0 || media.height <= 0 || current.scale <= 0) {
    return undefined;
  }
  // The box before the drag moved and scaled it.
  const width = media.width / current.scale;
  const height = media.height / current.scale;
  const centreX = media.x + media.width / 2 - current.x;
  const centreY = media.y + media.height / 2 - current.y;
  return {
    x: thumb.x + thumb.width / 2 - centreX,
    y: thumb.y + thumb.height / 2 - centreY,
    scale: Math.max(thumb.width / width, thumb.height / height),
  };
}

/** The look of a picture that leaves without a thumbnail: it fades where it is. */
export function fadeOut(current: Placement): DragLook {
  return {
    x: current.x,
    y: current.y,
    scale: current.scale * 0.9,
    media: 0,
    backdrop: 0,
    chrome: 0,
  };
}

/** The look of a picture on its way to a thumbnail. */
export function landing(target: Placement): DragLook {
  return { ...target, media: 0, backdrop: 0, chrome: 0 };
}
