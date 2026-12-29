// The seekers' map annotations as the Map tab uses them (02 §4.6, §7.4), as
// plain functions: the contract's shapes against the map's, what the server
// holds merged with what this device has queued, and the manual constraints
// the elimination takes from them. Nothing here reads a hider's data; a
// hider's client never has any annotation to pass (D6).
import type { AnnotationShape as WireShape } from "@jetlag/api";
import type { ConstraintSpec, PolygonRings } from "@jetlag/geo";
import type { OutboxRecord } from "@jetlag/client";
import type {
  AnnotationInput,
  AnnotationMark,
  AnnotationShape,
} from "@jetlag/map";

/** What the server holds of one annotation. */
export interface StoredAnnotation {
  readonly id: string;
  readonly shape: WireShape;
  /** Grows with every applied write in the game; the newer one wins. */
  readonly rev: number;
}

/** The outbox record types of the annotation routes. */
export const ADD = "AddAnnotation";
export const EDIT = "EditAnnotation";
export const DELETE = "DeleteAnnotation";

const PENDING = new Set<OutboxRecord["status"]>([
  "queued",
  "sending",
  "courier",
]);

/** The id the server makes of the create's `Idempotency-Key`. */
export const annotationIdOf = (requestId: string): string =>
  `ann_${requestId.toLowerCase()}`;

// -- shapes ------------------------------------------------------------------

/** The map's positions are `[lon, lat]`, the contract's `{ lat, lon }`. */
export function toMapShape(shape: WireShape): AnnotationShape {
  switch (shape.kind) {
    case "pin":
      return {
        kind: "pin",
        point: [shape.point.lon, shape.point.lat],
        note: shape.note,
      };
    case "line":
      return {
        kind: "line",
        points: shape.points.map((p) => [p.lon, p.lat] as const),
        note: shape.note,
      };
    case "area":
      return {
        kind: "area",
        purpose: shape.purpose,
        ring: shape.ring.map((p) => [p.lon, p.lat] as const),
        note: shape.note,
      };
    case "label":
      return {
        kind: "label",
        point: [shape.point.lon, shape.point.lat],
        text: shape.text,
      };
    case "station":
      return {
        kind: "station",
        stationId: shape.stationId,
        mark: shape.mark,
        note: shape.note,
      };
  }
}

export function toWireShape(shape: AnnotationShape): WireShape {
  switch (shape.kind) {
    case "pin":
      return {
        kind: "pin",
        point: { lat: shape.point[1], lon: shape.point[0] },
        note: shape.note,
      };
    case "line":
      return {
        kind: "line",
        points: shape.points.map((p) => ({ lat: p[1], lon: p[0] })),
        note: shape.note,
      };
    case "area":
      return {
        kind: "area",
        purpose: shape.purpose,
        ring: shape.ring.map((p) => ({ lat: p[1], lon: p[0] })),
        note: shape.note,
      };
    case "label":
      return {
        kind: "label",
        point: { lat: shape.point[1], lon: shape.point[0] },
        text: shape.text,
      };
    case "station":
      return {
        kind: "station",
        stationId: shape.stationId,
        mark: shape.mark,
        note: shape.note,
      };
  }
}

// -- merging -----------------------------------------------------------------

/** The payload of an annotation record, if it is one of this run's. */
function payloadOf(
  record: OutboxRecord,
  runId: string,
): { annotationId?: string; shape?: WireShape } | undefined {
  const value = record.payload;
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return undefined;
  }
  const p = value as { readonly [key: string]: unknown };
  if (p["runId"] !== runId) return undefined;
  return {
    ...(typeof p["annotationId"] === "string"
      ? { annotationId: p["annotationId"] }
      : {}),
    ...(typeof p["shape"] === "object" && p["shape"] !== null
      ? { shape: p["shape"] as unknown as WireShape }
      : {}),
  };
}

/**
 * What the map draws: the annotations the server holds, with this device's
 * undelivered changes on top, in the order they were made. A change not yet
 * sent shows as it will be and is marked pending; one the server refused is
 * not shown. A create that the server already holds (its frame came before
 * the outbox noticed) is the server's, not pending.
 */
export function mergeAnnotations(
  stored: ReadonlyMap<string, StoredAnnotation>,
  records: readonly OutboxRecord[],
  runId: string,
): AnnotationInput[] {
  const shown = new Map<string, AnnotationInput>();
  for (const a of stored.values()) {
    shown.set(a.id, { id: a.id, shape: toMapShape(a.shape) });
  }
  const queued = records
    .filter((r) =>
      PENDING.has(r.status) && (r.type === ADD || r.type === EDIT ||
        r.type === DELETE)
    )
    .sort((a, b) => a.order - b.order);
  for (const record of queued) {
    const payload = payloadOf(record, runId);
    if (payload === undefined) continue;
    if (record.type === ADD) {
      const id = annotationIdOf(record.requestId);
      if (payload.shape === undefined || stored.has(id)) continue;
      shown.set(id, {
        id,
        shape: toMapShape(payload.shape),
        pending: true,
      });
    } else if (record.type === EDIT) {
      const id = payload.annotationId;
      if (id === undefined || payload.shape === undefined) continue;
      if (!shown.has(id)) continue;
      shown.set(id, {
        id,
        shape: toMapShape(payload.shape),
        pending: true,
      });
    } else {
      const id = payload.annotationId;
      if (id !== undefined) shown.delete(id);
    }
  }
  return [...shown.values()];
}

/** The annotations that are still waiting to reach the server. */
export function pendingCount(annotations: readonly AnnotationInput[]): number {
  return annotations.filter((a) => a.pending === true).length;
}

// -- station marks -----------------------------------------------------------

/** The mark on each station, as the annotations have them (the last one wins). */
export function marksOf(
  annotations: readonly AnnotationInput[],
): ReadonlyMap<string, { id: string; mark: AnnotationMark }> {
  const marks = new Map<string, { id: string; mark: AnnotationMark }>();
  for (const a of annotations) {
    if (a.shape.kind === "station") {
      marks.set(a.shape.stationId, { id: a.id, mark: a.shape.mark });
    }
  }
  return marks;
}

// -- manual constraints ------------------------------------------------------

/**
 * One manual constraint of the seekers' elimination (02 §4.6): an "eliminate
 * area" polygon or a station mark. Each is its annotation's, so switching it
 * off keeps the drawing.
 */
export interface ManualConstraint {
  /** The constraint's id in the engine, `manual:<annotation id>`. */
  readonly id: string;
  readonly annotationId: string;
  readonly kind: "area" | "station";
  /** Switched on. A person can switch any of them off. */
  readonly enabled: boolean;
  readonly spec: ConstraintSpec;
}

/** The station marks that rule a station out, or in. `suspect` rules nothing. */
const RULES_OUT = new Set<AnnotationMark>([
  "cleared",
  "eliminated",
  "photo_mismatch",
]);

/** A ring as GeoJSON rings: `[lon, lat]`, closed. */
function ringsOf(ring: readonly (readonly [number, number])[]): PolygonRings {
  const first = ring[0];
  const closed = first === undefined ? ring : [...ring, first];
  return [closed.map((p) => [p[0], p[1]] as const)];
}

/**
 * The manual constraints of the annotations: "eliminate" areas rule out the
 * stations whose zone lies wholly inside; a station marked cleared, ruled out
 * or photo mismatch is ruled out; one marked photo match is the only one left.
 * `off` holds the annotation ids the person switched off.
 */
export function manualConstraintsOf(
  annotations: readonly AnnotationInput[],
  off: ReadonlySet<string>,
): ManualConstraint[] {
  const out: ManualConstraint[] = [];
  for (const a of annotations) {
    const s = a.shape;
    const base = {
      id: `manual:${a.id}`,
      annotationId: a.id,
      enabled: !off.has(a.id),
    };
    if (s.kind === "area" && s.purpose === "eliminate") {
      out.push({
        ...base,
        kind: "area",
        spec: {
          kind: "eliminate_area",
          polygons: [ringsOf(s.ring as readonly (readonly [number, number])[])],
        },
      });
    } else if (s.kind === "station" && s.mark !== "suspect") {
      out.push({
        ...base,
        kind: "station",
        spec: {
          kind: "stations",
          ids: [s.stationId],
          relation: RULES_OUT.has(s.mark) ? "except" : "only",
        },
      });
    }
  }
  return out;
}

/**
 * What the map draws for the annotations: a ruled-out area the person
 * switched off is drawn as a plain note area, so the map shows it no longer
 * rules anything out.
 */
export function drawnAnnotations(
  annotations: readonly AnnotationInput[],
  off: ReadonlySet<string>,
): AnnotationInput[] {
  return annotations.map((a) =>
    off.has(a.id) && a.shape.kind === "area" && a.shape.purpose === "eliminate"
      ? { ...a, shape: { ...a.shape, purpose: "note" as const } }
      : a
  );
}
