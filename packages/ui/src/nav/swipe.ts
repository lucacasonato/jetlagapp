// The maths of the swipe-back gesture and its settling animation, apart from
// the DOM so it can be tested. Offsets are in pixels along the reading
// direction: 0 is the screen at rest and `width` is the screen gone.

/** The strip along the start edge where a swipe can begin, in CSS pixels. */
export const EDGE_ZONE = 20;
/** Movement before a press becomes a swipe, in CSS pixels. */
export const SLOP = 8;
/** A release faster than this (pixels per millisecond) decides on its own. */
export const FLICK_VELOCITY = 0.5;
/** A pointer that has not moved for this long (ms) has no velocity. */
export const STILL_MS = 100;
/** A release past this share of the width goes back. */
export const COMMIT_SHARE = 0.4;

export type Release = "commit" | "cancel";

/** What a release does: a flick decides, otherwise the half it is in. */
export function decideRelease(
  offset: number,
  width: number,
  velocity: number,
): Release {
  if (velocity >= FLICK_VELOCITY) return "commit";
  if (velocity <= -FLICK_VELOCITY) return "cancel";
  return width > 0 && offset / width >= COMMIT_SHARE ? "commit" : "cancel";
}

/** Share of the width the screen has left, 0 to 1. */
export function progressOf(offset: number, width: number): number {
  if (width <= 0) return 0;
  return Math.min(1, Math.max(0, offset / width));
}

/** The movement along the reading direction, from the pointer movement. */
export function alongDirection(
  clientX: number,
  startX: number,
  direction: 1 | -1,
): number {
  return (clientX - startX) * direction;
}

/** Whether a press at `clientX` is in the start-edge zone of a host. */
export function inEdgeZone(
  clientX: number,
  host: { readonly left: number; readonly right: number },
  direction: 1 | -1,
  zone: number = EDGE_ZONE,
): boolean {
  return direction === 1
    ? clientX >= host.left && clientX - host.left <= zone
    : clientX <= host.right && host.right - clientX <= zone;
}

export interface Motion {
  readonly x: number;
  readonly v: number;
}

export interface SpringParams {
  readonly stiffness: number;
  readonly damping: number;
}

/** `motion.spring.default` (04 §2.8). */
export const DEFAULT_SPRING: SpringParams = { stiffness: 380, damping: 30 };

/**
 * One step of a spring towards `target`, in seconds. Small substeps keep it
 * stable at any frame rate. Mass is 1.
 */
export function springStep(
  from: Motion,
  target: number,
  dt: number,
  spring: SpringParams = DEFAULT_SPRING,
): Motion {
  const steps = Math.max(1, Math.ceil(dt / 0.004));
  const h = dt / steps;
  let { x, v } = from;
  for (let i = 0; i < steps; i += 1) {
    const a = spring.stiffness * (target - x) - spring.damping * v;
    v += a * h;
    x += v * h;
  }
  return { x, v };
}

/** At rest within half a pixel. */
export function isSettled(motion: Motion, target: number): boolean {
  return Math.abs(target - motion.x) < 0.5 && Math.abs(motion.v) < 5;
}

/** The preview of a predictive back gesture (Android look). */
export function previewStyle(
  progress: number,
  edge: "left" | "right",
  width: number,
): {
  readonly translate: number;
  readonly scale: number;
  readonly radius: number;
} {
  const sign = edge === "left" ? 1 : -1;
  return {
    translate: sign * Math.min(progress, 1) * Math.min(24, width * 0.06),
    scale: 1 - 0.1 * progress,
    radius: 28 * Math.min(progress * 4, 1),
  };
}
