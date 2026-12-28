import { describe, expect, test } from "vitest";
import {
  areaM2,
  type BorderPart,
  borderResult,
  buildStyle,
  editorData,
  insertVertex,
  moveVertex,
  partsBounds,
  partsOf,
  type Position,
  removeVertex,
} from "./index.ts";

// A 0.01 degree square near Monaco, a smaller one inside it, one beside it.
const square = (x: number, y: number, size: number): Position[] => [
  [x, y],
  [x + size, y],
  [x + size, y + size],
  [x, y + size],
];
const outer: BorderPart = {
  id: "a",
  mode: "add",
  ring: square(7.4, 43.72, 0.01),
};
const beside: BorderPart = {
  id: "b",
  mode: "add",
  ring: square(7.41, 43.72, 0.01),
};
const hole: BorderPart = {
  id: "c",
  mode: "subtract",
  ring: square(7.403, 43.723, 0.004),
};

describe("border parts", () => {
  test("added parts join and subtracted parts cut a hole", () => {
    const one = areaM2(borderResult([outer]));
    // About 806 m by 1112 m at this latitude.
    expect(one).toBeGreaterThan(880_000);
    expect(one).toBeLessThan(910_000);
    expect(areaM2(borderResult([outer, beside]))).toBeCloseTo(2 * one, -3);
    const cut = borderResult([outer, hole]);
    expect(cut).toHaveLength(1);
    expect(cut[0]).toHaveLength(2);
    expect(areaM2(cut)).toBeCloseTo(one * (1 - 0.16), -3);
  });

  test("nothing added is no border, and a part with two corners counts for nothing", () => {
    expect(borderResult([hole])).toEqual([]);
    expect(borderResult([{ id: "x", mode: "add", ring: [[0, 0], [1, 1]] }]))
      .toEqual([]);
  });

  test("corners are inserted at the middle of an edge, moved and removed", () => {
    const ring = outer.ring;
    const more = insertVertex(ring, 3);
    expect(more).toHaveLength(5);
    // The edge from the last corner back to the first.
    expect(more[4]![0]).toBe(7.4);
    expect(more[4]![1]).toBeCloseTo(43.725, 9);
    expect(moveVertex(ring, 1, [8, 44])[1]).toEqual([8, 44]);
    expect(removeVertex(more, 4)).toEqual(ring);
    // A triangle keeps its corners.
    const triangle = ring.slice(0, 3);
    expect(removeVertex(triangle, 0)).toBe(triangle);
  });

  test("bounds cover every corner, and an import becomes parts", () => {
    expect(partsBounds([outer, beside])).toEqual([7.4, 43.72, 7.42, 43.73]);
    expect(partsBounds([])).toBeUndefined();
    const parts = partsOf(
      borderResult([outer, hole]),
      "subtract",
      (i) => `p${i}`,
    );
    expect(parts).toEqual([{ id: "p0", mode: "subtract", ring: outer.ring }]);
  });
});

describe("editor data", () => {
  test("the result, each part's edge, and handles only for the selected part", () => {
    const data = editorData({
      parts: [outer, hole],
      selectedPart: "c",
      selectedVertex: 2,
      handles: true,
    });
    expect(data.areas.features.map((f) => f.properties.role)).toEqual([
      "result",
      "subtract",
    ]);
    const edges = data.edges.features.map((f) => f.properties);
    expect(edges.filter((e) => e.role === "result")).toHaveLength(2);
    expect(edges.find((e) => e.partId === "c")).toMatchObject({
      role: "subtract",
      selected: true,
    });
    const handles = data.handles.features.map((f) => f.properties);
    expect(handles.filter((h) => h.role === "vertex")).toHaveLength(4);
    expect(handles.filter((h) => h.role === "mid")).toHaveLength(4);
    expect(handles.every((h) => h.partId === "c")).toBe(true);
    expect(handles.filter((h) => h.selected)).toEqual([
      { role: "vertex", partId: "c", index: 2, selected: true, touch: false },
    ]);
    expect(editorData({ parts: [outer], selectedPart: "a" }).handles.features)
      .toEqual([]);
  });

  test("finger-sized handles, and only the result and the selected part's edge", () => {
    const data = editorData({
      parts: [outer, beside, hole],
      selectedPart: "b",
      handles: true,
      touch: true,
      partEdges: false,
    });
    expect(data.handles.features.every((f) => f.properties.touch)).toBe(true);
    expect(
      data.edges.features.filter((f) => f.properties.role !== "result").map((
        f,
      ) => f.properties.partId),
    ).toEqual(["b"]);
  });

  test("a previewed boundary is outlined joined to the border", () => {
    const data = editorData({
      parts: [outer],
      preview: borderResult([beside]),
    });
    const preview = data.edges.features.filter((f) =>
      f.properties.role === "preview"
    );
    // One outline round both squares, not one per square.
    expect(preview).toHaveLength(1);
    const xs = preview[0]!.geometry.coordinates.map((p) => p[0]);
    expect(Math.min(...xs)).toBeCloseTo(7.4, 9);
    expect(Math.max(...xs)).toBeCloseTo(7.42, 9);
  });

  test("a drawing closes on its first corner once it has three", () => {
    const two = editorData({
      drawing: { mode: "add", points: square(7.4, 43.72, 0.01).slice(0, 2) },
    });
    expect(two.handles.features.map((f) => f.properties.role)).toEqual([
      "point",
      "point",
    ]);
    expect(two.areas.features).toEqual([]);
    const three = editorData({
      drawing: { mode: "add", points: square(7.4, 43.72, 0.01).slice(0, 3) },
    });
    expect(three.handles.features[0]!.properties.role).toBe("first");
    expect(three.areas.features[0]!.properties.role).toBe("drawing");
  });

  test("stations take the game map's images, rings for lines, issues and picks", () => {
    const data = editorData({
      stations: [
        { id: "s1", at: [7.42, 43.73], name: "Monaco", state: "included" },
        {
          id: "s2",
          at: [7.43, 43.74],
          name: "Bus",
          state: "excluded",
          highlight: "#e3000b",
        },
        {
          id: "s3",
          at: [7.44, 43.74],
          name: "New",
          state: "added",
          issue: "warning",
        },
      ],
      selectedStation: "s3",
      pickedStations: new Set(["s1"]),
    });
    expect(data.stations.features.map((f) => f.properties)).toEqual([
      expect.objectContaining({
        icon: "station:default",
        picked: true,
        highlight: "",
      }),
      expect.objectContaining({
        icon: "station:eliminated",
        highlight: "#e3000b",
      }),
      expect.objectContaining({
        icon: "station:selected",
        issue: "warning",
        selected: true,
      }),
    ]);
  });

  test("the style has the editor's sources and its layers above the stations", () => {
    const style = buildStyle({
      theme: "dark",
      basemap: null,
      lang: "en",
      visible: new Set(["stations"]),
    });
    for (const s of ["ed-areas", "ed-edges", "ed-handles", "ed-stations"]) {
      expect(style.sources[s]).toBeDefined();
    }
    const ids = style.layers.map((l) => l.id);
    expect(ids.indexOf("overlay-ed-vertices")).toBeGreaterThan(
      ids.indexOf("overlay-stations"),
    );
    expect(ids.indexOf("overlay-ed-vertices")).toBeGreaterThan(
      ids.indexOf("overlay-ed-stations"),
    );
  });
});
