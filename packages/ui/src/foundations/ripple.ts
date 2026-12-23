// Press feedback for Pressable (04 §3.2): the Android ripple and the iOS
// minimum press time. Apart from the component so the geometry is tested.

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface Size {
  readonly width: number;
  readonly height: number;
}

/** The side of the element the ripple is drawn at before it is scaled. */
export const RIPPLE_BASE = 200;

/** Distance from a point inside a box to the box's farthest corner. */
export function farthestCorner(point: Point, box: Size): number {
  return Math.hypot(
    Math.max(point.x, box.width - point.x),
    Math.max(point.y, box.height - point.y),
  );
}

/**
 * The transform of a ripple that is centred on `origin` and reaches the
 * farthest corner of `box` when `progress` is 1. Compositor only: a
 * translation and a scale.
 */
export function rippleTransform(
  origin: Point,
  box: Size,
  progress: number,
): string {
  const scale = (2 * farthestCorner(origin, box) / RIPPLE_BASE) * progress;
  return new DOMMatrix()
    .translate(origin.x - RIPPLE_BASE / 2, origin.y - RIPPLE_BASE / 2)
    .scale(scale)
    .toString();
}

/** Where a pointer event is inside the element, in CSS pixels. */
export function pointInside(
  event: { readonly clientX: number; readonly clientY: number },
  rect: DOMRectReadOnly,
): Point {
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}

export function isInside(point: Point, box: Size): boolean {
  return point.x >= 0 && point.y >= 0 && point.x <= box.width &&
    point.y <= box.height;
}

/** Milliseconds from a duration token value such as `450ms` or `0.45s`. */
export function parseDuration(value: string, fallback: number): number {
  const text = value.trim();
  const number = Number.parseFloat(text);
  if (Number.isNaN(number)) return fallback;
  return text.endsWith("ms")
    ? number
    : text.endsWith("s")
    ? number * 1000
    : fallback;
}
