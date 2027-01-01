// Question overlays, the elimination mask and the candidate edge as GL
// features (04 §5.7 `QuestionGeometryOverlay`, `EliminationMask`,
// `CandidateArea`; 02 §4.5). The caller passes only what the viewer may see:
// a result shows the answered side, and the hider's own dot comes only through
// `hiderPrivate` (D6).

import type {
  DiagramLineKind,
  DiagramOutcome,
  DiagramPointKind,
  DiagramRegion,
  MultiPoly,
  QuestionCategory,
  QuestionGeometry,
  QuestionVariant,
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

/** Which sentence labels a region (`maps.diagram.label.<kind>`). */
export const DIAGRAM_LABELS = [
  "ifYes",
  "ifNo",
  "ifCloser",
  "ifFurther",
  "ifHotter",
  "ifColder",
  "inArea",
  "hiderHere",
] as const;
export type DiagramLabel = (typeof DIAGRAM_LABELS)[number];

/**
 * Whether a region is drawn in a mode. A result shows the side the answer is
 * on; tentacle options that were not the answer are public too, because they
 * are what the seekers asked about.
 */
export function shownInMode(
  mode: OverlayMode,
  region: Pick<DiagramRegion, "answered" | "outcome">,
): boolean {
  return mode === "preview" || region.answered ||
    region.outcome === "tentacleOther";
}

/**
 * How a region is filled. The outcome names the side of the question, not
 * what the answer did to it: "no" is the ruled-out look (the mask's grey
 * hatch) only while the answer is not known. In a result the answered side
 * is where the hider is, so it is never drawn as ruled out: a "no" answer
 * keeps the "no" side, and that side is solid like a kept "yes" side.
 */
export function lookOf(
  mode: OverlayMode,
  region: Pick<DiagramRegion, "answered" | "outcome">,
): DiagramOutcome {
  return mode === "result" && region.answered && region.outcome === "no"
    ? "yes"
    : region.outcome;
}

/** The label of a region, or none (tentacle options, other sides of a result). */
export function regionLabel(
  variant: QuestionVariant,
  outcome: DiagramOutcome,
  answered: boolean,
  mode: OverlayMode,
  viewer: "hider" | "seeker",
): DiagramLabel | undefined {
  if (mode === "result") {
    if (!answered) return undefined;
    return viewer === "hider" ? "hiderHere" : "inArea";
  }
  switch (outcome) {
    case "yes":
      return variant === "measuring" ? "ifCloser" : "ifYes";
    case "no":
      return variant === "measuring" ? "ifFurther" : "ifNo";
    case "hotter":
      return "ifHotter";
    case "colder":
      return "ifColder";
    default:
      return undefined;
  }
}

export interface AreaProps {
  readonly id: string;
  readonly layerId: string;
  readonly outcome: DiagramOutcome;
  /** The fill it is drawn with (`lookOf`). */
  readonly look: DiagramOutcome;
  readonly category: QuestionCategory;
  readonly mode: OverlayMode;
}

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

export interface OverlayData {
  readonly areas: FeatureCollection<MultiPolygonGeometry, AreaProps>;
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
  const areas: OverlayData["areas"]["features"][number][] = [];
  const lines: OverlayData["lines"]["features"][number][] = [];
  const points: OverlayData["points"]["features"][number][] = [];
  const labels: OverlayData["labels"]["features"][number][] = [];

  for (const q of questions) {
    const g = q.geometry;
    for (const r of g.regions) {
      if (!shownInMode(q.mode, r) || r.polygons.length === 0) continue;
      areas.push({
        type: "Feature",
        id: r.id,
        geometry: { type: "MultiPolygon", coordinates: r.polygons },
        properties: {
          id: r.id,
          layerId: QUESTION_LAYER,
          outcome: r.outcome,
          look: lookOf(q.mode, r),
          category: g.category,
          mode: q.mode,
        },
      });
      const label = regionLabel(
        g.variant,
        r.outcome,
        r.answered,
        q.mode,
        q.viewer,
      );
      if (label !== undefined) {
        // The hider's own caption sits under their dot.
        const own = label === "hiderHere" && q.viewer === "hider";
        labels.push({
          type: "Feature",
          id: r.id,
          geometry: {
            type: "Point",
            coordinates: own ? q.hiderAt : r.labelAt,
          },
          properties: {
            id: r.id,
            layerId: QUESTION_LAYER,
            text: labelOf(label),
            below: own,
          },
        });
      }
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
    areas: collection(areas),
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
