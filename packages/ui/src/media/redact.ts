// What the photo redactor draws (PhotoRedactor), as plain data and functions.
// A mark is in the picture's own coordinates, scaled to 0..1 on each side, so
// it means the same at every zoom and at every export size. The editor shows
// the marks; the caller burns them into the pixels it sends.

export type RedactTool = "pixelate" | "box" | "move";

export interface RedactPoint {
  /** 0 at the left edge of the picture, 1 at the right. */
  readonly x: number;
  /** 0 at the top edge of the picture, 1 at the bottom. */
  readonly y: number;
}

export type RedactMark =
  | {
    readonly kind: "box";
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  }
  | {
    readonly kind: "pixelate";
    readonly points: readonly RedactPoint[];
    /** Half the brush width, as a share of the picture's long side. */
    readonly radius: number;
  };

/** The brush is this wide on screen at any zoom, in CSS pixels. */
export const BRUSH_SCREEN_RADIUS = 16;
/** A box smaller than this on screen is a slip of the finger, not a box. */
export const MIN_BOX_SCREEN = 6;
/** Mosaic cells per long side: coarse enough that no letter or sign shape survives. */
export const PIXEL_CELLS = 24;
/** Zoom range of the editor. */
export const REDACT_MAX_SCALE = 6;

export interface Size {
  readonly width: number;
  readonly height: number;
}

/** The side of one mosaic cell, in pixels of a picture of this size. */
export function cellSize(size: Size): number {
  return Math.max(
    4,
    Math.round(Math.max(size.width, size.height) / PIXEL_CELLS),
  );
}

const clamp01 = (n: number): number => Math.min(1, Math.max(0, n));

/** The box two corners span, inside the picture. */
export function boxBetween(
  a: RedactPoint,
  b: RedactPoint,
): Extract<RedactMark, { kind: "box" }> {
  const x1 = clamp01(Math.min(a.x, b.x));
  const y1 = clamp01(Math.min(a.y, b.y));
  const x2 = clamp01(Math.max(a.x, b.x));
  const y2 = clamp01(Math.max(a.y, b.y));
  return { kind: "box", x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
}

/**
 * How the picture sits in the stage: `fit` is CSS pixels per picture pixel at
 * zoom 1, and the view's scale and offset (from the stage centre) come on top.
 */
export interface Placement {
  readonly stage: Size;
  readonly image: Size;
  readonly scale: number;
  readonly x: number;
  readonly y: number;
}

/** CSS pixels per picture pixel at zoom 1: the picture fits the stage. */
export function fitOf(stage: Size, image: Size): number {
  if (image.width <= 0 || image.height <= 0) return 1;
  return Math.min(stage.width / image.width, stage.height / image.height);
}

/** A point on the stage (from its top-left corner) in picture coordinates. */
export function toPicture(
  point: { x: number; y: number },
  placement: Placement,
): RedactPoint {
  const { stage, image, scale, x, y } = placement;
  const fit = fitOf(stage, image);
  const cx = (point.x - stage.width / 2 - x) / scale;
  const cy = (point.y - stage.height / 2 - y) / scale;
  return {
    x: (cx / fit + image.width / 2) / image.width,
    y: (cy / fit + image.height / 2) / image.height,
  };
}

/** The brush radius for the current zoom, as a share of the long side. */
export function brushRadius(placement: Placement): number {
  const fit = fitOf(placement.stage, placement.image);
  const long = Math.max(placement.image.width, placement.image.height);
  if (long <= 0 || fit <= 0) return 0.02;
  return BRUSH_SCREEN_RADIUS / (fit * placement.scale) / long;
}

/** Whether a box is big enough on screen to keep. */
export function keepsBox(
  box: Extract<RedactMark, { kind: "box" }>,
  placement: Placement,
): boolean {
  const fit = fitOf(placement.stage, placement.image) * placement.scale;
  return box.width * placement.image.width * fit >= MIN_BOX_SCREEN &&
    box.height * placement.image.height * fit >= MIN_BOX_SCREEN;
}

/** Adds a point to a stroke unless it is right on top of the last one. */
export function extend(
  points: readonly RedactPoint[],
  next: RedactPoint,
  radius: number,
): readonly RedactPoint[] {
  const last = points.at(-1);
  if (
    last !== undefined &&
    Math.hypot(next.x - last.x, next.y - last.y) < radius / 4
  ) {
    return points;
  }
  return [...points, next];
}

/** The zoom of the editor: a scale and the offset of the picture's centre. */
export interface RedactView {
  readonly scale: number;
  readonly x: number;
  readonly y: number;
}

export const REDACT_FIT: RedactView = { scale: 1, x: 0, y: 0 };

/**
 * Keeps the scale in range and the picture in the stage: a picture larger
 * than the stage pans until its edge meets the stage's edge, a smaller one
 * stays centred.
 */
export function clampRedactView(
  view: RedactView,
  stage: Size,
  image: Size,
): RedactView {
  const scale = Math.min(REDACT_MAX_SCALE, Math.max(1, view.scale));
  const fit = fitOf(stage, image) * scale;
  const limitX = Math.max(0, (image.width * fit - stage.width) / 2);
  const limitY = Math.max(0, (image.height * fit - stage.height) / 2);
  return {
    scale,
    // `+ 0` turns -0 into 0.
    x: Math.min(limitX, Math.max(-limitX, view.x)) + 0,
    y: Math.min(limitY, Math.max(-limitY, view.y)) + 0,
  };
}

/**
 * Multiplies the scale by `factor` and keeps the stage point `focus` (from
 * the stage centre) over the same part of the picture.
 */
export function zoomRedact(
  view: RedactView,
  factor: number,
  focus: { x: number; y: number },
  stage: Size,
  image: Size,
): RedactView {
  const scale = Math.min(REDACT_MAX_SCALE, Math.max(1, view.scale * factor));
  const ratio = scale / view.scale;
  return clampRedactView(
    {
      scale,
      x: focus.x - (focus.x - view.x) * ratio,
      y: focus.y - (focus.y - view.y) * ratio,
    },
    stage,
    image,
  );
}
