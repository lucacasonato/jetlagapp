import { describe, expect, test } from "vitest";
import {
  ANNOTATION_MARKS,
  annotationData,
  type AnnotationInput,
  buildStyle,
  draftData,
  freehandLine,
  imageNames,
  layerGroups,
  pathLengthM,
  type Position,
  simplifyIndexes,
} from "./index.ts";
import type { MapScene } from "./scene.ts";

const A: Position = [7.42, 43.73];
const B: Position = [7.43, 43.74];
const C: Position = [7.425, 43.745];

const stations = new Map<string, Position>([["s1", C]]);
const stationAt = (id: string) => stations.get(id);

const all: AnnotationInput[] = [
  { id: "pin", shape: { kind: "pin", point: A, note: "Meet here" } },
  { id: "line", shape: { kind: "line", points: [A, B], note: null } },
  {
    id: "area",
    shape: { kind: "area", purpose: "eliminate", ring: [A, B, C], note: null },
  },
  { id: "label", shape: { kind: "label", point: B, text: "Harbour" } },
  {
    id: "mark",
    shape: { kind: "station", stationId: "s1", mark: "suspect", note: null },
    pending: true,
  },
  {
    id: "lost",
    shape: { kind: "station", stationId: "nope", mark: "cleared", note: null },
  },
];

describe("annotationData", () => {
  test("puts each kind in its source with its properties", () => {
    const data = annotationData(all, { stationAt });
    expect(data.points.features.map((f) => f.properties.id)).toEqual([
      "pin",
      "label",
      "mark",
    ]);
    expect(data.lines.features.map((f) => f.properties.id)).toEqual(["line"]);
    const area = data.areas.features[0]!;
    expect(area.properties.purpose).toBe("eliminate");
    // The ring is closed for GL.
    expect(area.geometry.coordinates[0]).toEqual([A, B, C, A]);
    const mark = data.points.features.find((f) => f.properties.id === "mark")!;
    expect(mark.geometry.coordinates).toEqual(C);
    expect(mark.properties).toMatchObject({ mark: "suspect", pending: true });
    const label = data.points.features.find((f) =>
      f.properties.id === "label"
    )!;
    expect(label.properties.text).toBe("Harbour");
  });

  test("a mark on a station the map does not have is not drawn", () => {
    const data = annotationData(all, { stationAt });
    expect(data.points.features.some((f) => f.properties.id === "lost")).toBe(
      false,
    );
  });

  test("the selected one stands out most and is drawn last", () => {
    const data = annotationData(all, {
      stationAt,
      selected: "pin",
      hovered: "label",
    });
    const points = data.points.features.map((f) => [
      f.properties.id,
      f.properties.emphasis,
    ]);
    expect(points).toEqual([["mark", 0], ["label", 1], ["pin", 2]]);
  });

  test("a long note is cut on the map", () => {
    const note = "a".repeat(80);
    const data = annotationData(
      [{ id: "p", shape: { kind: "pin", point: A, note } }],
      { stationAt },
    );
    const text = data.points.features[0]!.properties.text;
    expect([...text].length).toBeLessThanOrEqual(32);
    expect(text.endsWith("…")).toBe(true);
  });
});

describe("draftData", () => {
  test("an area shows its shape once it has three corners, the first one larger", () => {
    const two = draftData({ tool: "area", points: [A, B] });
    expect(two.features.some((f) => f.properties.role === "preview")).toBe(
      false,
    );
    const three = draftData({ tool: "area", points: [A, B, C] });
    expect(three.features.map((f) => f.properties.role)).toEqual([
      "preview",
      "path",
      "first",
      "vertex",
      "vertex",
    ]);
  });

  test("a measurement carries its total on the last point", () => {
    const data = draftData({ tool: "measure", points: [A, B] }, "1.4 km");
    const texts = data.features.map((f) => f.properties.text);
    expect(texts).toEqual(["", "", "1.4 km"]);
  });

  test("a freehand stroke is a path only", () => {
    const data = draftData({ tool: "line", points: [A, B, C] });
    expect(data.features.map((f) => f.properties.role)).toEqual(["path"]);
  });

  test("nothing to draw is an empty collection", () => {
    expect(draftData(undefined).features).toEqual([]);
  });
});

describe("freehand lines", () => {
  test("simplification keeps the ends and the corners", () => {
    const points = [
      { x: 0, y: 0 },
      { x: 5, y: 0.2 },
      { x: 10, y: 0 },
      { x: 10, y: 5 },
      { x: 10.1, y: 10 },
    ];
    expect(simplifyIndexes(points, 1)).toEqual([0, 2, 4]);
  });

  test("a stroke is simplified and kept under the point limit", () => {
    const stroke = Array.from({ length: 5000 }, (_, i) => ({
      point: { x: i, y: Math.sin(i / 3) * 40 },
      at: [7 + i * 1e-5, 43] as Position,
    }));
    const line = freehandLine(stroke, 1.5, 2000)!;
    expect(line.length).toBeGreaterThanOrEqual(2);
    expect(line.length).toBeLessThanOrEqual(2000);
    expect(line[0]).toEqual(stroke[0]!.at);
    expect(line.at(-1)).toEqual(stroke.at(-1)!.at);
  });

  test("a tap is not a line", () => {
    const stroke = [
      { point: { x: 10, y: 10 }, at: A },
      { point: { x: 12, y: 11 }, at: B },
    ];
    expect(freehandLine(stroke)).toBeUndefined();
  });

  test("measures along the ellipsoid", () => {
    // About 111 km per degree of latitude.
    const length = pathLengthM([[7, 43], [7, 44]]);
    expect(length).toBeGreaterThan(110_000);
    expect(length).toBeLessThan(112_000);
  });
});

describe("the style", () => {
  test("every mark has a badge image", () => {
    const names = new Set(imageNames());
    for (const mark of ANNOTATION_MARKS) {
      expect(names.has(`ann:mark:${mark}`), mark).toBe(true);
    }
    for (
      const name of [
        "ann:pin",
        "ann:label",
        "ann:label-selected",
        "ann:eliminate",
      ]
    ) {
      expect(names.has(name), name).toBe(true);
    }
  });

  test("the annotations toggle switches the layers but not the draft", () => {
    const style = buildStyle({
      theme: "light",
      basemap: null,
      lang: "en",
      visible: new Set(),
    });
    const layer = (id: string) => style.layers.find((l) => l.id === id);
    expect(layer("overlay-ann-line")?.layout).toMatchObject({
      visibility: "none",
    });
    expect(layer("overlay-draft-line")?.layout?.visibility).toBeUndefined();
  });

  test("the notes group is there only when the screen asks for it", () => {
    const scene = {
      counts: {
        stations: 0,
        pois: {},
        divisions: { 1: 0, 2: 0, 3: 0, 4: 0 },
        transitLines: 0,
        metroLines: 0,
        exclusions: 0,
      },
    } as unknown as MapScene;
    const ids = (annotations: boolean) =>
      layerGroups(scene, { players: [], zones: [], annotations }).map((g) =>
        g.id
      );
    expect(ids(true)).toContain("notes");
    expect(ids(false)).not.toContain("notes");
  });
});
