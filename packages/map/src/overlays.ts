// Question overlays, the elimination mask and the candidate edge as GL
// features (04 §5.7 `QuestionGeometryOverlay`, `EliminationMask`,
// `CandidateArea`; 02 §4.5). The caller passes only what the viewer may see:
// a result shows the answered side, and the hider's own dot comes only through
// `hiderPrivate` (D6).

import type {
  DiagramLineKind,
  DiagramPointKind,
  MultiPoly,
  QuestionCategory,
  QuestionGeometry,
} from "./diagram.ts";
import type { HiderPrivate } from "./private.ts";
import type {
  FeatureCollection,
  LineGeometry,
  MultiPolygonGeometry,
  PointGeometry,
  Position,
} from "./scene.ts";

/** A preview outlines both outcomes; a result shows the answer. */
export type OverlayMode = "preview" | "result";

interface OverlayBase {
  readonly geometry: QuestionGeometry;
  readonly mode: OverlayMode;
  /** When it was asked: a caption under the point it was asked from. */
  readonly askedAt?: Temporal.Instant | undefined;
}

/** What a seeker sees: the answered side only. */
export interface SeekerOverlay extends OverlayBase {
  readonly viewer: "seeker";
}

/** What the hider sees: the same, and where they are. Hider client only. */
export interface HiderOverlay extends OverlayBase {
  readonly viewer: "hider";
  readonly hiderAt: Position;
}

export type QuestionOverlay = SeekerOverlay | HiderPrivate<HiderOverlay>;

/**
 * The words on a question's map: each possible answer's caption above its
 * picture (`maps.diagram.label.<kind>`), and the hider's own dot.
 */
export const DIAGRAM_LABELS = [
  "ifYes",
  "ifNo",
  "ifCloser",
  "ifFurther",
  "ifHotter",
  "ifColder",
  "ifInReach",
  "ifOutOfReach",
  "hiderHere",
] as const;
export type DiagramLabel = (typeof DIAGRAM_LABELS)[number];

export interface EdgeProps {
  readonly id: string;
  readonly layerId: string;
  readonly kind: DiagramLineKind;
  readonly category: QuestionCategory;
}

export interface PointProps {
  readonly id: string;
  readonly layerId: string;
  readonly kind: DiagramPointKind | "hider";
  readonly name: string;
}

export interface LabelProps {
  readonly id: string;
  readonly layerId: string;
  readonly text: string;
  /** Under its point (the hider's own dot) instead of centred on it. */
  readonly below: boolean;
}

/**
 * What the map draws of the questions: their lines and markers. No side is
 * filled: what the answers rule out is one hatched shape of its own
 * (`excludedArea`), and the area that is still possible has nothing over it.
 */
export interface OverlayData {
  readonly lines: FeatureCollection<LineGeometry, EdgeProps>;
  readonly points: FeatureCollection<PointGeometry, PointProps>;
  readonly labels: FeatureCollection<PointGeometry, LabelProps>;
}

/** The toggle all question geometry is under. */
export const QUESTION_LAYER = "questions";

/**
 * `labelOf` writes a region's sentence from the message catalog; it is called
 * once per label.
 */
export function overlayData(
  questions: readonly QuestionOverlay[],
  labelOf: (label: DiagramLabel) => string,
  askedAtOf?: (at: Temporal.Instant) => string,
): OverlayData {
  const lines: OverlayData["lines"]["features"][number][] = [];
  const points: OverlayData["points"]["features"][number][] = [];
  const labels: OverlayData["labels"]["features"][number][] = [];

  for (const q of questions) {
    const g = q.geometry;
    // The hider's own dot has a caption under it. Nothing else is worded
    // on the map: the sides are told apart by what is hatched.
    if (q.viewer === "hider" && q.mode === "result") {
      labels.push({
        type: "Feature",
        id: `${g.id}:hiderHere`,
        geometry: { type: "Point", coordinates: q.hiderAt },
        properties: {
          id: `${g.id}:hiderHere`,
          layerId: QUESTION_LAYER,
          text: labelOf("hiderHere"),
          below: true,
        },
      });
    }
    for (const line of g.lines) {
      line.lines.forEach((part, i) => {
        const id = `${line.id}:${i}`;
        lines.push({
          type: "Feature",
          id,
          geometry: { type: "LineString", coordinates: part },
          properties: {
            id,
            layerId: QUESTION_LAYER,
            kind: line.kind,
            category: g.category,
          },
        });
      });
    }
    // A thermometer is asked from its end pin, every other question from
    // its one ask point.
    const askedFrom = g.points.some((p) => p.kind === "askEnd")
      ? "askEnd"
      : "ask";
    const caption = q.askedAt === undefined || askedAtOf === undefined
      ? undefined
      : askedAtOf(q.askedAt);
    for (const p of g.points) {
      const name = caption !== undefined && p.kind === askedFrom
        ? caption
        : p.name ?? "";
      points.push({
        type: "Feature",
        id: p.id,
        geometry: { type: "Point", coordinates: p.at },
        properties: {
          id: p.id,
          layerId: QUESTION_LAYER,
          kind: p.kind,
          name,
        },
      });
    }
    if (q.viewer === "hider") {
      points.push({
        type: "Feature",
        id: `${g.id}:hider`,
        geometry: { type: "Point", coordinates: q.hiderAt },
        properties: {
          id: `${g.id}:hider`,
          layerId: QUESTION_LAYER,
          kind: "hider",
          name: "",
        },
      });
    }
  }

  const collection = <G, P>(
    features: {
      type: "Feature";
      id?: string | number;
      geometry: G;
      properties: P;
    }[],
  ): FeatureCollection<G, P> => ({ type: "FeatureCollection", features });
  return {
    lines: collection(lines),
    points: collection(points),
    labels: collection(labels),
  };
}

/** One multipolygon as a collection, for a layer that is a single shape. */
export function singleArea(
  polygons: MultiPoly,
): FeatureCollection<MultiPolygonGeometry, Record<string, never>> {
  return {
    type: "FeatureCollection",
    features: polygons.length === 0 ? [] : [{
      type: "Feature",
      geometry: { type: "MultiPolygon", coordinates: polygons },
      properties: {},
    }],
  };
}
