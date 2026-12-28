// Map authoring (02 §1.3–1.6, DS-11) as GL features: the border an author is
// drawing (parts that add and parts that subtract, the corners of the selected
// part and the midpoints where a corner can be inserted), the part being
// drawn, a boundary previewed before it is imported, and the editor's
// stations (included, excluded, added by hand, highlighted by a line, with a
// validation issue). The editor's state lives in the screen and its draft; this
// only turns it into map data, and gives the small geometry the editor needs.

import * as clip from "polyclip-ts";
import type { MultiPoly } from "./diagram.ts";
import type {
  FeatureCollection,
  LineGeometry,
  PointGeometry,
  PolygonGeometry,
  Position,
} from "./scene.ts";

/** Whether a part of the border adds its area or cuts it out (02 §1.3). */
export const BORDER_PART_MODES = ["add", "subtract"] as const;
export type BorderPartMode = (typeof BORDER_PART_MODES)[number];

/** One shape of the border: a drawn polygon or an imported boundary. */
export interface BorderPart {
  readonly id: string;
  readonly mode: BorderPartMode;
  /** The outer ring, without repeating the first point. */
  readonly ring: readonly Position[];
}

/** A polygon needs this many corners. */
export const MIN_RING_POINTS = 3;

/** How a station stands in the draft. */
export const EDITOR_STATION_STATES = [
  "included",
  "excluded",
  "added",
] as const;
export type EditorStationState = (typeof EDITOR_STATION_STATES)[number];

/** One station of the draft, as the editor draws it. */
export interface EditorStation {
  readonly id: string;
  readonly at: Position;
  /** The curated name, drawn beside it from zoom 13. */
  readonly name: string;
  readonly state: EditorStationState;
  /** The colour of the line it is highlighted for (`#rrggbb`), if any. */
  readonly highlight?: string | undefined;
  /** The worst validation issue that names it. */
  readonly issue?: "error" | "warning" | undefined;
}

export interface EditorInput {
  readonly parts?: readonly BorderPart[] | undefined;
  /** The part whose corners can be moved, inserted and removed. */
  readonly selectedPart?: string | undefined;
  /** The selected corner of the selected part. */
  readonly selectedVertex?: number | undefined;
  /** Show the corner handles of the selected part. */
  readonly handles?: boolean | undefined;
  /** Corners of a part being drawn, in the order they were placed. */
  readonly drawing?:
    | { readonly mode: BorderPartMode; readonly points: readonly Position[] }
    | undefined;
  /** A boundary shown before it is imported. */
  readonly preview?: MultiPoly | undefined;
  readonly stations?: readonly EditorStation[] | undefined;
  readonly selectedStation?: string | undefined;
  /** Stations picked together, for a merge. */
  readonly pickedStations?: ReadonlySet<string> | undefined;
  /** Draw each part's own edge. Off: only the border as it will be. */
  readonly partEdges?: boolean | undefined;
  /** Finger-sized handles (touch looks): 24 pt corners, 16 pt midpoints. */
  readonly touch?: boolean | undefined;
}

export type EditorAreaProps = {
  /** `result`: the border as it will be; `subtract`: a part cut out; `preview`; `drawing`. */
  readonly role: "result" | "subtract" | "preview" | "drawing";
};
export type EditorEdgeProps = {
  readonly role: "part" | "subtract" | "result" | "drawing" | "preview";
  readonly partId: string;
  readonly selected: boolean;
};
export type EditorHandleProps = {
  /** `vertex` a corner; `mid` the middle of an edge (a press inserts a corner there); `first` the first corner of a drawing, which closes it. */
  readonly role: "vertex" | "mid" | "first" | "point";
  readonly partId: string;
  /** Corner index, or for `mid` the index of the corner before it. */
  readonly index: number;
  readonly selected: boolean;
  /** Finger-sized. */
  readonly touch: boolean;
};
export type EditorStationProps = {
  readonly id: string;
  readonly name: string;
  readonly state: EditorStationState;
  /** The station image (`station:<state>` of the game map). */
  readonly icon: string;
  readonly highlight: string;
  readonly issue: "" | "error" | "warning";
  readonly selected: boolean;
  readonly picked: boolean;
};

export type EditorAreaGeometry = PolygonGeometry | {
  readonly type: "MultiPolygon";
  readonly coordinates: MultiPoly;
};

export interface EditorData {
  readonly areas: FeatureCollection<EditorAreaGeometry, EditorAreaProps>;
  readonly edges: FeatureCollection<LineGeometry, EditorEdgeProps>;
  readonly handles: FeatureCollection<PointGeometry, EditorHandleProps>;
  readonly stations: FeatureCollection<PointGeometry, EditorStationProps>;
}

/** Nothing to draw. */
export const EMPTY_EDITOR: EditorData = editorData({});

type Pair = [number, number];

const closed = (ring: readonly Position[]): Pair[] => {
  const out = ring.map((p): Pair => [p[0], p[1]]);
  const first = out[0];
  const last = out[out.length - 1];
  if (first !== undefined && (first[0] !== last![0] || first[1] !== last![1])) {
    out.push([first[0], first[1]]);
  }
  return out;
};

const toMulti = (geom: clip.Geom): MultiPoly => {
  const first = geom[0]?.[0];
  if (first !== undefined && typeof first[0] === "number") {
    return [geom as unknown as Pair[][]];
  }
  return geom as unknown as MultiPoly;
};

const usable = (part: BorderPart) => part.ring.length >= MIN_RING_POINTS;

/**
 * The border the parts make: every added part joined, then every subtracted
 * part cut out of it. Holes are allowed. Empty when nothing is added.
 */
export function borderResult(parts: readonly BorderPart[]): MultiPoly {
  const add = parts.filter((p) => p.mode === "add" && usable(p));
  const cut = parts.filter((p) => p.mode === "subtract" && usable(p));
  if (add.length === 0) return [];
  const polys = (list: BorderPart[]) =>
    list.map((p) => [closed(p.ring)] as clip.Geom);
  const [first, ...rest] = polys(add);
  let result = toMulti(
    rest.length === 0 ? first! : clip.union(first!, ...rest),
  );
  if (cut.length > 0) {
    result = toMulti(clip.difference(result as clip.Geom, ...polys(cut)));
  }
  return result;
}

/**
 * Area in square metres, planar on an equirectangular projection at each
 * ring's latitude (as `@jetlag/geo` measures areas). Good to a fraction of a
 * percent for a city or a country; it is a readout, not a rule value.
 */
export function areaM2(multi: MultiPoly): number {
  let total = 0;
  for (const poly of multi) {
    poly.forEach((ring, i) => {
      const lat0 = ring.reduce((s, v) => s + v[1], 0) /
        Math.max(1, ring.length);
      const kx = 111_319.49 * Math.cos(lat0 * Math.PI / 180);
      const ky = 110_574;
      let a = 0;
      for (let j = 0; j < ring.length - 1; j++) {
        a += ring[j]![0] * ring[j + 1]![1] - ring[j + 1]![0] * ring[j]![1];
      }
      const area = Math.abs(a) / 2 * kx * ky;
      total += i === 0 ? area : -area;
    });
  }
  return Math.max(0, total);
}

/** `[west, south, east, north]` around every corner of the parts, or `undefined`. */
export function partsBounds(
  parts: readonly { readonly ring: readonly Position[] }[],
): readonly [number, number, number, number] | undefined {
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  for (const part of parts) {
    for (const [x, y] of part.ring) {
      w = Math.min(w, x);
      e = Math.max(e, x);
      s = Math.min(s, y);
      n = Math.max(n, y);
    }
  }
  return w <= e && s <= n ? [w, s, e, n] : undefined;
}

/** The middle of the edge from corner `index` to the next one (the ring wraps). */
export function edgeMidpoint(
  ring: readonly Position[],
  index: number,
): Position {
  const a = ring[index]!;
  const b = ring[(index + 1) % ring.length]!;
  return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
}

/** The ring with a corner put after `index`, at `at` (default: the middle of that edge). */
export function insertVertex(
  ring: readonly Position[],
  index: number,
  at: Position = edgeMidpoint(ring, index),
): Position[] {
  return [...ring.slice(0, index + 1), at, ...ring.slice(index + 1)];
}

/** The ring without corner `index`, or the ring as it was when that would leave too few. */
export function removeVertex(
  ring: readonly Position[],
  index: number,
): readonly Position[] {
  if (ring.length <= MIN_RING_POINTS) return ring;
  return ring.filter((_, i) => i !== index);
}

/** The ring with corner `index` at `at`. */
export function moveVertex(
  ring: readonly Position[],
  index: number,
  at: Position,
): Position[] {
  return ring.map((p, i) => (i === index ? at : p));
}

/** A multipolygon's outer rings, as parts to edit (an imported boundary). */
export function partsOf(
  multi: MultiPoly,
  mode: BorderPartMode,
  id: (index: number) => string,
): BorderPart[] {
  return multi.map((poly, i) => ({
    id: id(i),
    mode,
    ring: (poly[0] ?? []).slice(0, -1),
  }));
}

function stationIcon(state: EditorStationState, selected: boolean): string {
  if (selected) return "station:selected";
  return state === "excluded" ? "station:eliminated" : "station:default";
}

/** The editor's map data. */
export function editorData(input: EditorInput): EditorData {
  const parts = input.parts ?? [];
  const areas: {
    type: "Feature";
    geometry: EditorAreaGeometry;
    properties: EditorAreaProps;
  }[] = [];
  const edges: {
    type: "Feature";
    geometry: LineGeometry;
    properties: EditorEdgeProps;
  }[] = [];
  const handles: {
    type: "Feature";
    geometry: PointGeometry;
    properties: EditorHandleProps;
  }[] = [];

  const result = borderResult(parts);
  if (result.length > 0) {
    areas.push({
      type: "Feature",
      geometry: { type: "MultiPolygon", coordinates: result },
      properties: { role: "result" },
    });
    for (const poly of result) {
      for (const ring of poly) {
        edges.push({
          type: "Feature",
          geometry: { type: "LineString", coordinates: ring },
          properties: { role: "result", partId: "", selected: false },
        });
      }
    }
  }
  const touch = input.touch === true;
  for (const part of parts) {
    if (!usable(part)) continue;
    const ring = closed(part.ring);
    const selected = part.id === input.selectedPart;
    if (part.mode === "subtract") {
      areas.push({
        type: "Feature",
        geometry: { type: "Polygon", coordinates: [ring] },
        properties: { role: "subtract" },
      });
    }
    if (input.partEdges === false && !selected) continue;
    edges.push({
      type: "Feature",
      geometry: { type: "LineString", coordinates: ring },
      properties: {
        role: part.mode === "subtract" ? "subtract" : "part",
        partId: part.id,
        selected,
      },
    });
  }

  const selected = parts.find((p) => p.id === input.selectedPart);
  if (input.handles === true && selected !== undefined) {
    const ring = selected.ring;
    ring.forEach((point, index) => {
      handles.push({
        type: "Feature",
        geometry: {
          type: "Point",
          coordinates: edgeMidpoint(ring, index),
        },
        properties: {
          role: "mid",
          partId: selected.id,
          index,
          selected: false,
          touch,
        },
      });
      handles.push({
        type: "Feature",
        geometry: { type: "Point", coordinates: point },
        properties: {
          role: "vertex",
          partId: selected.id,
          index,
          selected: index === input.selectedVertex,
          touch,
        },
      });
    });
  }

  const drawing = input.drawing;
  if (drawing !== undefined && drawing.points.length > 0) {
    const points = drawing.points;
    if (points.length >= MIN_RING_POINTS) {
      areas.push({
        type: "Feature",
        geometry: { type: "Polygon", coordinates: [closed(points)] },
        properties: { role: "drawing" },
      });
    }
    if (points.length >= 2) {
      edges.push({
        type: "Feature",
        geometry: { type: "LineString", coordinates: points },
        properties: { role: "drawing", partId: "", selected: true },
      });
    }
    points.forEach((point, index) => {
      handles.push({
        type: "Feature",
        geometry: { type: "Point", coordinates: point },
        properties: {
          role: index === 0 && points.length >= MIN_RING_POINTS
            ? "first"
            : "point",
          partId: "",
          index,
          selected: index === points.length - 1,
          touch,
        },
      });
    });
  }

  if (input.preview !== undefined && input.preview.length > 0) {
    areas.push({
      type: "Feature",
      geometry: { type: "MultiPolygon", coordinates: input.preview },
      properties: { role: "preview" },
    });
    // The outline the border would have with it added: the preview joined
    // to the border as it is, so the author sees the result, not two shapes.
    const joined = result.length === 0 ? input.preview : toMulti(
      clip.union(result as clip.Geom, input.preview as clip.Geom),
    );
    for (const poly of joined) {
      for (const ring of poly) {
        edges.push({
          type: "Feature",
          geometry: { type: "LineString", coordinates: ring },
          properties: { role: "preview", partId: "", selected: false },
        });
      }
    }
  }

  const picked = input.pickedStations ?? new Set<string>();
  const stations = (input.stations ?? []).map((s) => {
    const isSelected = s.id === input.selectedStation;
    return {
      type: "Feature" as const,
      geometry: { type: "Point" as const, coordinates: s.at },
      properties: {
        id: s.id,
        name: s.name,
        state: s.state,
        icon: stationIcon(s.state, isSelected),
        highlight: s.highlight ?? "",
        issue: s.issue ?? "",
        selected: isSelected,
        picked: picked.has(s.id),
      } satisfies EditorStationProps,
    };
  });

  return {
    areas: { type: "FeatureCollection", features: areas },
    edges: { type: "FeatureCollection", features: edges },
    handles: { type: "FeatureCollection", features: handles },
    stations: { type: "FeatureCollection", features: stations },
  };
}
