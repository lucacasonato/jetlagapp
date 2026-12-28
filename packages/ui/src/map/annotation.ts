// Types and helpers of the annotation components (DS-24, 02 §4.6): the
// toolbar, the layer, the editor sheet and the list. The shapes are
// `@jetlag/map`'s, which are the annotation contract's with map positions.

import type { IconName } from "@jetlag/tokens";
import {
  type AnnotationDraft,
  type AnnotationInput,
  type AnnotationMark,
  type AnnotationPurpose,
  type AnnotationShape,
  type CameraTarget,
  FIT_PADDING,
  pathLengthM,
  type Position,
} from "@jetlag/map";
import type { MsgRef } from "../msg.ts";

export type {
  AnnotationDraft,
  AnnotationInput,
  AnnotationMark,
  AnnotationPurpose,
  AnnotationShape,
};

/** The toolbar's tools. Measure is local to the device and never stored. */
export const ANNOTATION_TOOLS = [
  "pin",
  "line",
  "area",
  "label",
  "station",
  "measure",
] as const;
export type AnnotationTool = (typeof ANNOTATION_TOOLS)[number];

/** The icon of a tool, and of the annotations it makes. */
export function toolIcon(tool: AnnotationTool): IconName {
  switch (tool) {
    case "pin":
      return "ui.locationPin";
    case "line":
      return "map.draw";
    case "area":
      return "map.area";
    case "label":
      return "map.label";
    case "station":
      return "map.station";
    case "measure":
      return "map.measure";
  }
}

/** The keyboard shortcut of a tool: a single key, no modifier. */
export function toolKey(tool: AnnotationTool): string {
  switch (tool) {
    case "label":
      // L is the line's.
      return "t";
    default:
      return tool[0]!;
  }
}

/**
 * What a gesture made. A pin, a label or a station mark still needs its note,
 * text or mark (the editor sheet); a line is complete; an area needs its
 * purpose. The screen decides.
 */
export type AnnotationPlacement =
  | { readonly kind: "pin"; readonly point: Position }
  | { readonly kind: "label"; readonly point: Position }
  | { readonly kind: "station"; readonly stationId: string }
  | { readonly kind: "line"; readonly points: readonly Position[] }
  | { readonly kind: "area"; readonly ring: readonly Position[] };

/** The tools that tap points into a draft. */
export function draftsPoints(tool: AnnotationTool | undefined): boolean {
  return tool === "area" || tool === "measure";
}

/** Corners an area needs before it can be closed. */
export const AREA_MIN_POINTS = 3;

/**
 * Undo inside the draft: drops the last point. `undefined` when the draft is
 * empty afterwards. A freehand line is one gesture and goes whole.
 */
export function undoDraft(
  draft: AnnotationDraft | undefined,
): AnnotationDraft | undefined {
  if (draft === undefined || draft.tool === "line") return undefined;
  const points = draft.points.slice(0, -1);
  return points.length === 0 ? undefined : { ...draft, points };
}

/** The area the draft closes to, if it has enough corners. */
export function closeDraft(
  draft: AnnotationDraft | undefined,
): AnnotationPlacement | undefined {
  if (draft?.tool !== "area" || draft.points.length < AREA_MIN_POINTS) {
    return undefined;
  }
  return { kind: "area", ring: draft.points };
}

/** The measured length of a measure draft, in metres. */
export function measuredM(
  draft: AnnotationDraft | undefined,
): number | undefined {
  if (draft?.tool !== "measure" || draft.points.length < 2) return undefined;
  return pathLengthM(draft.points);
}

/** The name of an annotation in the list and the toolbar: one sentence. */
export function describeAnnotation(
  a: AnnotationInput,
  stationName: (id: string) => string | undefined,
): MsgRef {
  const s = a.shape;
  switch (s.kind) {
    case "pin":
      return s.note === null
        ? { key: "maps.annotation.list.pinEmpty" }
        : { key: "maps.annotation.list.pin", params: { note: s.note } };
    case "line": {
      const length = { metres: pathLengthM(s.points) };
      return s.note === null
        ? { key: "maps.annotation.list.line", params: { length } }
        : {
          key: "maps.annotation.list.lineNote",
          params: { length, note: s.note },
        };
    }
    case "area":
      return s.note === null
        ? { key: `maps.annotation.list.area.${s.purpose}` }
        : {
          key: `maps.annotation.list.areaNote.${s.purpose}`,
          params: { note: s.note },
        };
    case "label":
      return { key: "maps.annotation.list.label", params: { text: s.text } };
    case "station": {
      const name = stationName(s.stationId);
      return name === undefined
        ? { key: "maps.annotation.list.unknownStation" }
        : {
          key: `maps.annotation.list.station.${s.mark}`,
          params: { station: name },
        };
    }
  }
}

/** Station names from a scene's stations, for `describeAnnotation`. */
export function stationNames(
  stations: {
    readonly features: readonly {
      readonly properties: { readonly id: string; readonly name: string };
    }[];
  },
): ReadonlyMap<string, string> {
  return new Map(
    stations.features.map((f) => [f.properties.id, f.properties.name]),
  );
}

/**
 * Where the camera goes to show an annotation (a list row's press): its
 * bounds for a line or an area, its place for the rest. `undefined` for a
 * mark on a station the map does not have.
 */
export function annotationCamera(
  a: AnnotationInput,
  stationAt: (id: string) => Position | undefined,
): CameraTarget | undefined {
  const s = a.shape;
  switch (s.kind) {
    case "pin":
    case "label":
      return { center: s.point, zoom: 16 };
    case "station": {
      const at = stationAt(s.stationId);
      return at === undefined ? undefined : { center: at, zoom: 16 };
    }
    case "line":
    case "area": {
      const points = s.kind === "line" ? s.points : s.ring;
      const lons = points.map((p) => p[0]);
      const lats = points.map((p) => p[1]);
      return {
        bounds: [
          Math.min(...lons),
          Math.min(...lats),
          Math.max(...lons),
          Math.max(...lats),
        ],
        padding: FIT_PADDING * 3,
      };
    }
  }
}
