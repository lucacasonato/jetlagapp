// What a seekers' map annotation draws (02 §4.6). Shared by the HTTP contract
// (`annotations.ts`) and the realtime `anns` frame, so it holds no time values.
// The measure tool is local to the device and is not stored.
import { z } from "zod";

export const ANNOTATION_LIMITS = {
  /** Live (not deleted) annotations per run. */
  perRun: 1000,
  /** Points of a freehand line. */
  linePoints: 2000,
  /** Points of an area's outer ring. */
  ringPoints: 1000,
  noteChars: 500,
  labelChars: 200,
} as const;

/** `ann_<Idempotency-Key of the create>`: the client knows it before the answer. */
export const zAnnotationId = z.string().regex(/^ann_[0-9a-f-]{36}$/);

export const zGeoPoint = z.object({
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
}).strict();

const note = z.string().min(1).max(ANNOTATION_LIMITS.noteChars).nullable();

/** The station marks of the toolbar (02 §4.6). */
export const STATION_MARKS = [
  "cleared",
  "eliminated",
  "suspect",
  "photo_match",
  "photo_mismatch",
] as const;

/**
 * What an area means. `eliminate` and `focus` areas are manual constraints
 * the seeker client's engine can apply; `note` is a drawing only.
 */
export const AREA_PURPOSES = ["note", "eliminate", "focus"] as const;

export const ANNOTATION_KINDS = [
  "pin",
  "line",
  "area",
  "label",
  "station",
] as const;

export const zAnnotationShape = z.discriminatedUnion("kind", [
  /** A pin with an optional note. */
  z.object({ kind: z.literal("pin"), point: zGeoPoint, note }).strict(),
  /** A freehand line. */
  z.object({
    kind: z.literal("line"),
    points: z.array(zGeoPoint).min(2).max(ANNOTATION_LIMITS.linePoints),
    note,
  }).strict(),
  /** A polygon: its outer ring, without repeating the first point. */
  z.object({
    kind: z.literal("area"),
    purpose: z.enum(AREA_PURPOSES),
    ring: z.array(zGeoPoint).min(3).max(ANNOTATION_LIMITS.ringPoints),
    note,
  }).strict(),
  /** A text label on the map. */
  z.object({
    kind: z.literal("label"),
    point: zGeoPoint,
    text: z.string().min(1).max(ANNOTATION_LIMITS.labelChars),
  }).strict(),
  /** A mark on a station of the game's map version. */
  z.object({
    kind: z.literal("station"),
    stationId: z.string().min(1).max(128),
    mark: z.enum(STATION_MARKS),
    note,
  }).strict(),
]);
export type AnnotationShape = z.infer<typeof zAnnotationShape>;
export type AnnotationKind = AnnotationShape["kind"];
