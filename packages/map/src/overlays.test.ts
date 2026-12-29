import { describe, expect, test } from "vitest";
import { loadRealMapFromDisk } from "@jetlag/fixtures/node";
import {
  areaShare,
  buildScene,
  defaultVisible,
  type DiagramSite,
  divisionGeometry,
  hiderPrivate,
  imageNames,
  layerGroups,
  legendSections,
  lookOf,
  measuringGeometry,
  type MultiPoly,
  overlayData,
  type Position,
  type QuestionGeometry,
  type QuestionOverlay,
  radarGeometry,
  regionLabel,
  tentacleGeometry,
  thermometerGeometry,
  voronoiGeometry,
} from "./index.ts";
import { labelPoint } from "./diagram.ts";

const real = await loadRealMapFromDisk();
const scene = buildScene(real.index, real.extras.layers);
const border = scene.border.features[0]!.geometry.coordinates as MultiPoly;
const [w, s, e, n] = scene.bbox;
const middle: Position = [(w + e) / 2, (s + n) / 2];

const sites: DiagramSite[] = [
  { id: "a", name: "A", at: [middle[0] - 0.004, middle[1] + 0.002] },
  { id: "b", name: "B", at: [middle[0] + 0.004, middle[1] + 0.001] },
  { id: "c", name: "C", at: [middle[0], middle[1] - 0.004] },
];

function inRing(
  ring: readonly (readonly [number, number])[],
  p: Position,
): boolean {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    if (
      yi > p[1] !== yj > p[1] && p[0] < (xj - xi) * (p[1] - yi) / (yj - yi) + xi
    ) {
      hit = !hit;
    }
  }
  return hit;
}

function inside(polygons: MultiPoly, p: Position): boolean {
  return polygons.some(([outer, ...holes]) =>
    inRing(outer!, p) && !holes.some((h) => inRing(h, p))
  );
}

const regionOf = (g: QuestionGeometry, outcome: string) =>
  g.regions.find((r) => r.outcome === outcome)!;

describe("question geometry", () => {
  test("radar: yes is inside the circle, no is the rest of the border", () => {
    const g = radarGeometry({
      id: "q1",
      border,
      anchor: middle,
      radiusM: 400,
      answer: "yes",
    });
    expect(g.category).toBe("radar");
    expect(regionOf(g, "yes").answered).toBe(true);
    expect(regionOf(g, "no").answered).toBe(false);
    expect(inside(regionOf(g, "yes").polygons, middle)).toBe(true);
    expect(inside(regionOf(g, "no").polygons, middle)).toBe(false);
    // The two sides add up to the border.
    const all = areaShare(regionOf(g, "yes").polygons, border) +
      areaShare(regionOf(g, "no").polygons, border);
    expect(all).toBeGreaterThan(0.98);
    expect(all).toBeLessThan(1.02);
    expect(g.lines[0]!.kind).toBe("radius");
    expect(g.points.map((p) => p.kind)).toEqual(["ask"]);
  });

  test("thermometer: hotter is the end's side and the bisector separates them", () => {
    const start: Position = [middle[0] - 0.003, middle[1]];
    const end: Position = [middle[0] + 0.003, middle[1]];
    const g = thermometerGeometry({
      id: "q2",
      border,
      start,
      end,
      answer: "hotter",
    });
    expect(
      inside(regionOf(g, "hotter").polygons, [middle[0] + 0.002, middle[1]]),
    )
      .toBe(true);
    expect(
      inside(regionOf(g, "colder").polygons, [middle[0] - 0.002, middle[1]]),
    )
      .toBe(true);
    expect(g.points.map((p) => p.kind)).toEqual(["ask", "askEnd"]);
    const bisector = g.lines[0]!.lines;
    expect(bisector.length).toBeGreaterThan(0);
    // The bisector runs through the midpoint, north to south.
    const through = bisector.flat().every((p) =>
      Math.abs(p[0] - middle[0]) < 1e-3
    );
    expect(through).toBe(true);
  });

  test("matching a place: yes is the cell of the nearest feature", () => {
    const anchor: Position = [sites[0]!.at[0] + 0.0005, sites[0]!.at[1]];
    const g = voronoiGeometry({
      id: "q3",
      border,
      anchor,
      sites,
      answer: "no",
    });
    expect(g.category).toBe("matching");
    expect(inside(regionOf(g, "yes").polygons, sites[0]!.at)).toBe(true);
    expect(inside(regionOf(g, "yes").polygons, sites[1]!.at)).toBe(false);
    expect(regionOf(g, "no").answered).toBe(true);
    expect(g.points.filter((p) => p.kind === "feature")).toHaveLength(3);
  });

  test("measuring: closer is inside the buffer around every feature", () => {
    const anchor: Position = [sites[2]!.at[0] + 0.001, sites[2]!.at[1] + 0.001];
    const g = measuringGeometry({
      id: "q4",
      border,
      anchor,
      sites,
      answer: "closer",
    });
    expect(inside(regionOf(g, "yes").polygons, sites[1]!.at)).toBe(true);
    expect(g.lines[0]!.kind).toBe("buffer");
    expect(g.lines[0]!.lines.length).toBeGreaterThan(0);
  });

  test("tentacles: the answered option is the hit, the rest are the others", () => {
    const g = tentacleGeometry({
      id: "q5",
      border,
      anchor: middle,
      radiusM: 700,
      options: sites,
      answer: "b",
    });
    const hit = g.regions.filter((r) => r.outcome === "tentacleHit");
    const other = g.regions.filter((r) => r.outcome === "tentacleOther");
    expect(hit.map((r) => r.id)).toEqual(["q5:b"]);
    expect(other).toHaveLength(2);
    const out = tentacleGeometry({
      id: "q6",
      border,
      anchor: middle,
      radiusM: 700,
      options: sites,
      answer: null,
    });
    expect(out.regions.some((r) => r.outcome === "no" && r.answered)).toBe(
      true,
    );
  });

  test("division match: yes is the seekers' own division inside the border", () => {
    const division = scene.divisions.features.find((f) =>
      f.properties.level === 1
    )!;
    const g = divisionGeometry({
      id: "q7",
      border,
      anchor: middle,
      division: division.geometry.coordinates as MultiPoly,
      answer: "yes",
    });
    expect(regionOf(g, "yes").polygons.length).toBeGreaterThan(0);
    expect(g.variant).toBe("divisionMatch");
  });

  test("the label point is inside its region and away from the edge", () => {
    const g = radarGeometry({
      id: "q8",
      border,
      anchor: middle,
      radiusM: 500,
      answer: "yes",
    });
    const at = labelPoint(regionOf(g, "yes").polygons);
    expect(inside(regionOf(g, "yes").polygons, at)).toBe(true);
    // The middle of a circle, give or take the grid.
    expect(Math.abs(at[0] - middle[0])).toBeLessThan(0.002);
  });
});

describe("overlay data", () => {
  const radar = radarGeometry({
    id: "r",
    border,
    anchor: middle,
    radiusM: 400,
    answer: "yes",
  });
  const labelOf = (label: string) => label;
  const seeker = (mode: "preview" | "result"): QuestionOverlay => ({
    geometry: radar,
    mode,
    viewer: "seeker",
  });

  test("a preview draws both sides, a result only the answered one", () => {
    expect(overlayData([seeker("preview")], labelOf).areas.features)
      .toHaveLength(2);
    const result = overlayData([seeker("result")], labelOf);
    expect(result.areas.features.map((f) => f.properties.outcome)).toEqual([
      "yes",
    ]);
  });

  test("a result never draws the answered side as ruled out, yes or no", () => {
    for (const answer of ["yes", "no"] as const) {
      const g = radarGeometry({
        id: `r-${answer}`,
        border,
        anchor: middle,
        radiusM: 400,
        answer,
      });
      const far: Position = [middle[0] + 0.01, middle[1] + 0.01];
      const result = overlayData(
        [{ geometry: g, mode: "result", viewer: "seeker" }],
        labelOf,
      ).areas.features;
      // Only the answered side is drawn, it holds the hider's area, and it is
      // drawn solid: the grey hatch means ruled out.
      expect(result).toHaveLength(1);
      const [kept] = result;
      expect(kept!.properties.outcome).toBe(answer);
      expect(kept!.properties.look).toBe("yes");
      const keptPolygons = kept!.geometry.coordinates as MultiPoly;
      expect(inside(keptPolygons, middle)).toBe(answer === "yes");
      expect(inside(keptPolygons, far)).toBe(answer === "no");
    }
  });

  test("a preview keeps the hatch on the no side", () => {
    expect(lookOf("preview", { outcome: "no", answered: true })).toBe("no");
    expect(lookOf("preview", { outcome: "no", answered: false })).toBe("no");
    expect(lookOf("result", { outcome: "no", answered: true })).toBe("yes");
    expect(lookOf("result", { outcome: "hotter", answered: true })).toBe(
      "hotter",
    );
    expect(lookOf("result", { outcome: "yes", answered: true })).toBe("yes");
  });

  test("the legend of a no result says the solid side is the no side", () => {
    const g = radarGeometry({
      id: "r-no",
      border,
      anchor: middle,
      radiusM: 400,
      answer: "no",
    });
    const sections = legendSections({
      scene,
      visible: new Set(["questions"] as const),
      stationStates: new Set(),
      players: [],
      zones: [],
      questions: [{ geometry: g, mode: "result" }],
    });
    const entries = sections.find((x) => x.id === "questions")!.entries;
    const keys = entries.map((x) => x.key);
    expect(keys).toContain("maps.legend.question.noKept");
    expect(keys).not.toContain("maps.legend.question.no");
    expect(entries.find((x) => x.id === "diagram:noKept")!.symbol).toEqual({
      kind: "diagram",
      outcome: "yes",
    });
  });

  test("labels follow mode and viewer", () => {
    const preview = overlayData([seeker("preview")], labelOf).labels.features;
    expect(preview.map((f) => f.properties.text).sort()).toEqual([
      "ifNo",
      "ifYes",
    ]);
    expect(
      overlayData([seeker("result")], labelOf).labels.features.map((f) =>
        f.properties.text
      ),
    ).toEqual(["inArea"]);
    const hider = hiderPrivate({
      geometry: radar,
      mode: "result" as const,
      viewer: "hider" as const,
      hiderAt: middle,
    });
    const own = overlayData([hider], labelOf);
    expect(own.labels.features.map((f) => f.properties.text)).toEqual([
      "hiderHere",
    ]);
    expect(own.points.features.some((f) => f.properties.kind === "hider")).toBe(
      true,
    );
  });

  test("a seeker's overlay never has a hider point", () => {
    const data = overlayData([seeker("result"), seeker("preview")], labelOf);
    expect(data.points.features.some((f) => f.properties.kind === "hider"))
      .toBe(false);
  });

  test("the hider's position only fits hider-private data", () => {
    // The checks are in the types: a seeker's overlay has no place for a
    // position, and a hider's overlay is only accepted through `hiderPrivate`.
    const seekerWithPosition: QuestionOverlay = {
      geometry: radar,
      mode: "result",
      viewer: "seeker",
      // @ts-expect-error a seeker overlay has no `hiderAt`
      hiderAt: middle,
    };
    // @ts-expect-error a hider overlay must come from `hiderPrivate`
    const unbranded: QuestionOverlay = {
      geometry: radar,
      mode: "result",
      viewer: "hider",
      hiderAt: middle,
    };
    expect([seekerWithPosition, unbranded]).toHaveLength(2);
  });

  test("regionLabel names the measuring sides apart from yes and no", () => {
    expect(regionLabel("measuring", "yes", true, "preview", "seeker")).toBe(
      "ifCloser",
    );
    expect(regionLabel("radar", "yes", true, "preview", "seeker")).toBe(
      "ifYes",
    );
    expect(regionLabel("tentacle", "tentacleOther", false, "preview", "seeker"))
      .toBeUndefined();
  });

  test("the tentacle options that were not the answer stay in a result", () => {
    const g = tentacleGeometry({
      id: "t",
      border,
      anchor: middle,
      radiusM: 700,
      options: sites,
      answer: "b",
    });
    const data = overlayData([{
      geometry: g,
      mode: "result",
      viewer: "seeker",
    }], labelOf);
    expect(data.areas.features).toHaveLength(3);
  });
});

describe("overlay layers", () => {
  test("every image the overlay layers name is drawn", () => {
    const names = new Set(imageNames());
    for (
      const name of [
        "eliminated-hatch",
        "diagram:no",
        "diagram:hotter",
        "diagram:colder",
        "diagram:ask",
        "diagram:askEnd",
      ]
    ) expect(names.has(name)).toBe(true);
  });

  test("the layer list has a group for them only when the screen has them", () => {
    const available = { players: [], zones: [] } as const;
    expect(layerGroups(scene, available).some((g) => g.id === "questions"))
      .toBe(false);
    const groups = layerGroups(scene, {
      ...available,
      overlays: ["questions", "eliminated", "candidates"],
    });
    const group = groups.find((g) => g.id === "questions")!;
    expect(group.items.map((i) => i.id)).toEqual([
      "questions",
      "eliminated",
      "candidates",
    ]);
    expect(defaultVisible(groups).has("eliminated")).toBe(true);
  });

  test("the legend lists the symbols of the questions on the map", () => {
    const g = thermometerGeometry({
      id: "t",
      border,
      start: [middle[0] - 0.003, middle[1]],
      end: [middle[0] + 0.003, middle[1]],
      answer: "hotter",
    });
    const visible = new Set(["questions", "eliminated"] as const);
    const sections = legendSections({
      scene,
      visible,
      stationStates: new Set(),
      players: [],
      zones: [],
      questions: [{ geometry: g, mode: "preview" }],
      eliminated: true,
    });
    const entries = sections.find((x) => x.id === "questions")!.entries.map((
      x,
    ) => x.id);
    expect(entries).toEqual([
      "diagram:hotter",
      "diagram:colder",
      "radius",
      "ask",
      "askEnd",
      "eliminated",
    ]);
  });

  test("area share of the whole border is one", () => {
    expect(areaShare(border, border)).toBeCloseTo(1, 5);
    expect(areaShare([], border)).toBe(0);
  });
});
