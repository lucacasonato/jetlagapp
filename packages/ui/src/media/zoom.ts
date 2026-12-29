// Zoom and pan of one picture, as plain functions (04 §5.3 MediaViewer).
// A view is the scale and the offset of the picture's centre from the centre
// of the stage, in CSS pixels.

export const MIN_SCALE = 1;
export const MAX_SCALE = 4;
/** What the zoom buttons multiply by. */
export const ZOOM_STEP = 2;

export interface ZoomView {
  readonly scale: number;
  readonly x: number;
  readonly y: number;
}

export interface Box {
  readonly width: number;
  readonly height: number;
}

export interface Point {
  readonly x: number;
  readonly y: number;
}

export const FIT: ZoomView = { scale: MIN_SCALE, x: 0, y: 0 };

export function clampScale(scale: number): number {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));
}

/**
 * Keeps the picture from leaving the stage. `content` is the size of the
 * picture at fit, centred on the stage: the stage's own size unless the
 * picture is smaller (a picture that fits between the bars, in a stage that
 * fills the screen). An axis the scaled picture does not overflow does not
 * pan, so there is no pan at fit, and a wide picture pans sideways before it
 * pans up and down. Beyond the stage, half the overflow.
 */
export function clampView(
  view: ZoomView,
  stage: Box,
  content: Box = stage,
): ZoomView {
  const scale = clampScale(view.scale);
  const limitX = Math.max(0, (content.width * scale - stage.width) / 2);
  const limitY = Math.max(0, (content.height * scale - stage.height) / 2);
  return {
    scale,
    // `+ 0` turns -0 into 0.
    x: Math.min(limitX, Math.max(-limitX, view.x)) + 0,
    y: Math.min(limitY, Math.max(-limitY, view.y)) + 0,
  };
}

/**
 * Multiplies the scale by `factor` and keeps the point under `focus` (given
 * from the stage centre) where it is, so a pinch or a wheel zooms where the
 * fingers are.
 */
export function zoomAt(
  view: ZoomView,
  factor: number,
  focus: Point,
  stage: Box,
  content: Box = stage,
): ZoomView {
  const scale = clampScale(view.scale * factor);
  const ratio = scale / view.scale;
  return clampView(
    {
      scale,
      x: focus.x - (focus.x - view.x) * ratio,
      y: focus.y - (focus.y - view.y) * ratio,
    },
    stage,
    content,
  );
}

export function pan(
  view: ZoomView,
  dx: number,
  dy: number,
  stage: Box,
  content: Box = stage,
): ZoomView {
  return clampView(
    { ...view, x: view.x + dx, y: view.y + dy },
    stage,
    content,
  );
}

export function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function midpoint(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/** The button step: zoom in, or back to fit when already at the largest scale. */
export function stepScale(view: ZoomView, direction: "in" | "out"): number {
  return direction === "in" ? view.scale * ZOOM_STEP : view.scale / ZOOM_STEP;
}
