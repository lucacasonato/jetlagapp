// The seekers' annotations (02 §4.6) as GL features, and the drawing in
// progress. The shapes are the ones of the annotation contract
// (`@jetlag/api` `annotation-shape.ts`) with map positions (`[lon, lat]`)
// instead of `{lat, lon}`: the screen converts. Annotations are seeker data;
// the hider's client never gets any (D6).

import { geodesicDistanceM } from "@jetlag/geo";
import type {
  FeatureCollection,
  LineGeometry,
  PointGeometry,
  PolygonGeometry,
  Position,
} from "./scene.ts";

/** The station marks of the toolbar. Same list as `STATION_MARKS` in `@jetlag/api`. */
export const ANNOTATION_MARKS = [
  "cleared",
  "eliminated",
  "suspect",
  "photo_match",
  "photo_mismatch",
] as const;
export type AnnotationMark = (typeof ANNOTATION_MARKS)[number];

/** What an area means. Same list as `AREA_PURPOSES` in `@jetlag/api`. */
export const ANNOTATION_PURPOSES = ["note", "eliminate", "focus"] as const;
export type AnnotationPurpose = (typeof ANNOTATION_PURPOSES)[number];

/** Limits of the contract (`ANNOTATION_LIMITS` in `@jetlag/api`). */
export const ANNOTATION_POINT_LIMITS = {
  linePoints: 2000,
  ringPoints: 1000,
  noteChars: 500,
  labelChars: 200,
} as const;

/** One annotation's shape, with map positions. */
export type AnnotationShape =
  | {
    readonly kind: "pin";
    readonly point: Position;
    readonly note: string | null;
  }
  | {
    readonly kind: "line";
    readonly points: readonly Position[];
    readonly note: string | null;
  }
  | {
    readonly kind: "area";
    readonly purpose: AnnotationPurpose;
    /** The outer ring, without repeating the first point. */
    readonly ring: readonly Position[];
    readonly note: string | null;
  }
  | {
    readonly kind: "label";
    readonly point: Position;
    readonly text: string;
  }
  | {
    readonly kind: "station";
    readonly stationId: string;
    readonly mark: AnnotationMark;
    readonly note: string | null;
  };
export type AnnotationKind = AnnotationShape["kind"];

/** An annotation as the layer draws it. */
export interface AnnotationInput {
  readonly id: string;
  readonly shape: AnnotationShape;
  /** Made on this device and not confirmed by the server yet (02 §7.4). */
  readonly pending?: boolean | undefined;
}

/** How much an annotation stands out: 0 normal, 1 hovered, 2 selected. */
export type AnnotationEmphasis = 0 | 1 | 2;

interface AnnotationProps {
  readonly id: string;
  readonly kind: AnnotationKind;
  readonly emphasis: AnnotationEmphasis;
  readonly pending: boolean;
}

export interface AreaProps extends AnnotationProps {
  readonly purpose: AnnotationPurpose;
}

export interface PointProps extends AnnotationProps {
  /** The label's text or the pin's note (empty without one). */
  readonly text: string;
  /** The station mark, or empty. */
  readonly mark: string;
}

export interface AnnotationData {
  readonly areas: FeatureCollection<PolygonGeometry, AreaProps>;
  readonly lines: FeatureCollection<LineGeometry, AnnotationProps>;
  readonly points: FeatureCollection<PointGeometry, PointProps>;
}

export interface AnnotationDataOptions {
  readonly selected?: string | undefined;
  readonly hovered?: string | undefined;
  /** Where a station is. A mark on a station the map lacks is not drawn. */
  readonly stationAt: (id: string) => Position | undefined;
}

/** A pin's note on the map is cut to this many characters. */
const NOTE_PREVIEW = 32;

function preview(note: string | null): string {
  if (note === null) return "";
  const line = note.split("\n")[0]!.trim();
  const chars = [...line];
  return chars.length > NOTE_PREVIEW
    ? `${chars.slice(0, NOTE_PREVIEW - 1).join("")}…`
    : line;
}

/** The GL features of the annotations. Selected and hovered ones stand out. */
export function annotationData(
  annotations: readonly AnnotationInput[],
  options: AnnotationDataOptions,
): AnnotationData {
  const areas: AnnotationData["areas"]["features"][number][] = [];
  const lines: AnnotationData["lines"]["features"][number][] = [];
  const points: AnnotationData["points"]["features"][number][] = [];
  for (const a of annotations) {
    const emphasis: AnnotationEmphasis = a.id === options.selected
      ? 2
      : a.id === options.hovered
      ? 1
      : 0;
    const base = {
      id: a.id,
      kind: a.shape.kind,
      emphasis,
      pending: a.pending === true,
    };
    const s = a.shape;
    switch (s.kind) {
      case "pin":
        points.push({
          type: "Feature",
          geometry: { type: "Point", coordinates: s.point },
          properties: { ...base, text: preview(s.note), mark: "" },
        });
        break;
      case "label":
        points.push({
          type: "Feature",
          geometry: { type: "Point", coordinates: s.point },
          properties: { ...base, text: s.text, mark: "" },
        });
        break;
      case "station": {
        const at = options.stationAt(s.stationId);
        if (at === undefined) break;
        points.push({
          type: "Feature",
          geometry: { type: "Point", coordinates: at },
          properties: { ...base, text: "", mark: s.mark },
        });
        break;
      }
      case "line":
        if (s.points.length < 2) break;
        lines.push({
          type: "Feature",
          geometry: { type: "LineString", coordinates: s.points },
          properties: base,
        });
        break;
      case "area":
        if (s.ring.length < 3) break;
        areas.push({
          type: "Feature",
          geometry: { type: "Polygon", coordinates: [closeRing(s.ring)] },
          properties: { ...base, purpose: s.purpose },
        });
        break;
    }
  }
  // The selected one is drawn last, on top of the rest.
  const order = <T extends { properties: { emphasis: number } }>(
    list: T[],
  ): T[] => list.sort((x, y) => x.properties.emphasis - y.properties.emphasis);
  return {
    areas: { type: "FeatureCollection", features: order(areas) },
    lines: { type: "FeatureCollection", features: order(lines) },
    points: { type: "FeatureCollection", features: order(points) },
  };
}

function closeRing(ring: readonly Position[]): Position[] {
  const first = ring[0]!;
  const last = ring[ring.length - 1]!;
  return first[0] === last[0] && first[1] === last[1]
    ? [...ring]
    : [...ring, first];
}

// ---- The drawing in progress ------------------------------------------------

/** What is being drawn: a freehand line, an area's corners, a measurement. */
export interface AnnotationDraft {
  readonly tool: "line" | "area" | "measure";
  readonly points: readonly Position[];
}

export interface DraftProps {
  /** `path` the line so far, `preview` an area's shape, `vertex` a corner. */
  readonly role: "path" | "preview" | "vertex" | "first";
  readonly tool: AnnotationDraft["tool"];
  /** The measured distance at the last point, as text (measure only). */
  readonly text: string;
}

export type DraftGeometry = PointGeometry | LineGeometry | PolygonGeometry;

/**
 * The draft as features: the path, an area's shape once it has three corners,
 * and its corners (the first one larger once the area can be closed on it).
 * A measurement's total is on its last point.
 */
export function draftData(
  draft: AnnotationDraft | undefined,
  total?: string,
): FeatureCollection<DraftGeometry, DraftProps> {
  const features: {
    type: "Feature";
    geometry: DraftGeometry;
    properties: DraftProps;
  }[] = [];
  if (draft === undefined || draft.points.length === 0) {
    return { type: "FeatureCollection", features };
  }
  const { tool, points } = draft;
  const props = (role: DraftProps["role"], text = ""): DraftProps => ({
    role,
    tool,
    text,
  });
  if (tool === "area" && points.length >= 3) {
    features.push({
      type: "Feature",
      geometry: { type: "Polygon", coordinates: [closeRing(points)] },
      properties: props("preview"),
    });
  }
  if (points.length >= 2) {
    features.push({
      type: "Feature",
      geometry: { type: "LineString", coordinates: points },
      properties: props("path"),
    });
  }
  if (tool !== "line") {
    points.forEach((point, i) => {
      const first = i === 0 && tool === "area" && points.length >= 3;
      const last = i === points.length - 1;
      features.push({
        type: "Feature",
        geometry: { type: "Point", coordinates: point },
        properties: props(
          first ? "first" : "vertex",
          last && tool === "measure" ? total ?? "" : "",
        ),
      });
    });
  }
  return { type: "FeatureCollection", features };
}

/** Length of a path in metres, along the ellipsoid. */
export function pathLengthM(points: readonly Position[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    total += geodesicDistanceM(
      { lon: a[0], lat: a[1] },
      { lon: b[0], lat: b[1] },
    );
  }
  return total;
}

// ---- Freehand simplification ---------------------------------------------------

export interface ScreenPoint {
  readonly x: number;
  readonly y: number;
}

/**
 * Ramer-Douglas-Peucker on screen points: the indexes of the points to keep,
 * first and last always. `tolerance` is in pixels, so a line keeps the detail
 * the person could see when they drew it.
 */
export function simplifyIndexes(
  points: readonly ScreenPoint[],
  tolerance: number,
): number[] {
  const n = points.length;
  if (n <= 2) return points.map((_, i) => i);
  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;
  const stack: [number, number][] = [[0, n - 1]];
  const t2 = tolerance * tolerance;
  while (stack.length > 0) {
    const [from, to] = stack.pop()!;
    const a = points[from]!;
    const b = points[to]!;
    let worst = -1;
    let worstD = t2;
    for (let i = from + 1; i < to; i++) {
      const d = segmentDistance2(points[i]!, a, b);
      if (d > worstD) {
        worst = i;
        worstD = d;
      }
    }
    if (worst !== -1) {
      keep[worst] = 1;
      stack.push([from, worst], [worst, to]);
    }
  }
  const out: number[] = [];
  keep.forEach((k, i) => {
    if (k === 1) out.push(i);
  });
  return out;
}

function segmentDistance2(p: ScreenPoint, a: ScreenPoint, b: ScreenPoint) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0
    ? 0
    : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  const x = a.x + t * dx - p.x;
  const y = a.y + t * dy - p.y;
  return x * x + y * y;
}

/**
 * A freehand stroke as the line to store: simplified at `tolerance` pixels,
 * and simplified harder until it fits the contract's point limit. `undefined`
 * when it is too short to be a line (a tap).
 */
export function freehandLine(
  stroke: readonly { readonly point: ScreenPoint; readonly at: Position }[],
  tolerance = 1.5,
  limit: number = ANNOTATION_POINT_LIMITS.linePoints,
): Position[] | undefined {
  if (stroke.length < 2) return undefined;
  const screen = stroke.map((s) => s.point);
  const first = screen[0]!;
  const reach = Math.max(
    ...screen.map((p) => Math.hypot(p.x - first.x, p.y - first.y)),
  );
  // Less than a finger's width: a tap, not a line.
  if (reach < 8) return undefined;
  let t = tolerance;
  let kept = simplifyIndexes(screen, t);
  while (kept.length > limit) {
    t *= 1.5;
    kept = simplifyIndexes(screen, t);
  }
  return kept.map((i) => stroke[i]!.at);
}
