// Geometry of the Android ripple and small helpers of the state layer
// (04 §3.2). Apart from the component so the maths is tested.

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface Size {
  readonly width: number;
  readonly height: number;
}

/** Distance from a point inside a box to the box's farthest corner. */
export function farthestCorner(point: Point, box: Size): number {
  return Math.hypot(
    Math.max(point.x, box.width - point.x),
    Math.max(point.y, box.height - point.y),
  );
}

export interface RippleGeometry {
  /** Diameter of the circle at its final size. */
  readonly size: number;
  /** Position of the circle's top-left corner in the element. */
  readonly left: number;
  readonly top: number;
}

/**
 * The circle of a ripple that is centred on `origin` and reaches the farthest
 * corner of `box`. It is laid out at this final size and only scaled, so the
 * browser rasterises it once and the animation is a compositor transform.
 */
export function rippleGeometry(origin: Point, box: Size): RippleGeometry {
  const radius = farthestCorner(origin, box);
  return { size: 2 * radius, left: origin.x - radius, top: origin.y - radius };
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

/**
 * The corner radius a shape really has, in pixels. A radius larger than half
 * the shorter side (the 9999px of a pill) is drawn as half of it, so the
 * measured radius is what a morph has to start from.
 */
export function realRadius(
  radius: string,
  box: Size,
): number {
  const text = radius.trim().split(/\s+/)[0] ?? "";
  const number = Number.parseFloat(text);
  if (Number.isNaN(number)) return 0;
  const short = Math.min(box.width, box.height);
  const px = text.endsWith("%") ? number / 100 * short : number;
  return Math.max(0, Math.min(px, short / 2));
}
