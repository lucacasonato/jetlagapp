import { describe, expect, test } from "vitest";
import { loadRealMapFromDisk } from "@jetlag/fixtures/node";
import {
  areaShare,
  askPointGeometry,
  buildScene,
  type DiagramSite,
  excludedArea,
  excludedBy,
  measuringGeometry,
  type MultiPoly,
  outcomeExclusions,
  type Position,
  radarGeometry,
  shownExclusion,
  tentacleGeometry,
  thermometerGeometry,
} from "./index.ts";
import { containsPoint, intersect } from "./diagram.ts";

const real = await loadRealMapFromDisk();
const scene = buildScene(real.index, real.extras.layers);
const border = scene.border.features[0]!.geometry.coordinates as MultiPoly;
const [w, s, e, n] = scene.bbox;
const middle: Position = [(w + e) / 2, (s + n) / 2];

/** A point of the game area about a kilometre from the middle. */
const far: Position = (() => {
  for (let i = 0; i < 400; i++) {
    const angle = i * 0.7;
    const p: Position = [
      middle[0] + Math.cos(angle) * 0.013,
      middle[1] + Math.sin(angle) * 0.009,
    ];
    if (containsPoint(border, p)) return p;
  }
  throw new Error("no point of the game area far from the middle");
})();

const radar = (id: string, answer: "yes" | "no", at = middle, radiusM = 400) =>
  radarGeometry({ id, border, anchor: at, radiusM, answer });
const answered = (geometry: ReturnType<typeof radar>) => ({
  geometry,
  mode: "result" as const,
});
const share = (area: MultiPoly) => areaShare(area, border);

describe("what one answer rules out", () => {
  test("a question that waits for its answer rules out nothing", () => {
    expect(excludedBy({ geometry: radar("p", "yes"), mode: "preview" }, border))
      .toEqual([]);
  });

  test("a question with no sides rules out nothing", () => {
    const g = askPointGeometry({
      id: "a",
      border,
      anchor: middle,
      category: "matching",
      variant: "voronoi",
    });
    expect(excludedBy(answered(g), border)).toEqual([]);
  });

  test("radar yes: everything outside the circle", () => {
    const out = excludedBy(answered(radar("y", "yes")), border);
    expect(containsPoint(out, middle)).toBe(false);
    expect(containsPoint(out, far)).toBe(true);
  });

  test("radar no: the circle", () => {
    const out = excludedBy(answered(radar("n", "no")), border);
    expect(containsPoint(out, middle)).toBe(true);
    expect(containsPoint(out, far)).toBe(false);
    const yes = excludedBy(answered(radar("y", "yes")), border);
    // The two answers split the game area between them.
    expect(share(out) + share(yes)).toBeCloseTo(1, 2);
  });

  test("thermometer hotter: the start's side", () => {
    const start: Position = [middle[0] - 0.003, middle[1]];
    const end: Position = [middle[0] + 0.003, middle[1]];
    const g = thermometerGeometry({
      id: "t",
      border,
      start,
      end,
      answer: "hotter",
    });
    const out = excludedBy(answered(g), border);
    expect(containsPoint(out, [middle[0] - 0.002, middle[1]])).toBe(true);
    expect(containsPoint(out, [middle[0] + 0.002, middle[1]])).toBe(false);
  });

  test("tentacles: all but the answered option's cell, or the circle", () => {
    const sites: DiagramSite[] = [
      { id: "a", name: "A", at: [middle[0] - 0.002, middle[1]] },
      { id: "b", name: "B", at: [middle[0] + 0.002, middle[1]] },
    ];
    const tentacle = (answer: string | null) =>
      tentacleGeometry({
        id: "x",
        border,
        anchor: middle,
        radiusM: 600,
        options: sites,
        answer,
      });
    const hit = excludedBy(answered(tentacle("b")), border);
    expect(containsPoint(hit, sites[0]!.at)).toBe(true);
    expect(containsPoint(hit, sites[1]!.at)).toBe(false);
    expect(containsPoint(hit, far)).toBe(true);
    const out = excludedBy(answered(tentacle(null)), border);
    expect(containsPoint(out, sites[0]!.at)).toBe(true);
    expect(containsPoint(out, far)).toBe(false);
  });
});

describe("everything ruled out", () => {
  test("no answers: nothing", () => {
    expect(excludedArea([], border)).toEqual([]);
    expect(
      excludedArea([{ geometry: radar("p", "no"), mode: "preview" }], border),
    ).toEqual([]);
  });

  test("overlapping answers are one shape, counted once", () => {
    const a = excludedBy(answered(radar("a", "no")), border);
    const shifted: Position = [middle[0] + 0.003, middle[1]];
    const b = excludedBy(answered(radar("b", "no", shifted)), border);
    const both = excludedArea(
      [answered(radar("a", "no")), answered(radar("b", "no", shifted))],
      border,
    );
    const overlap = share(intersect(a, b));
    expect(overlap).toBeGreaterThan(0);
    expect(share(both)).toBeCloseTo(share(a) + share(b) - overlap, 4);
    // No two parts of the shape cover the same place: its area is its
    // parts' areas added up.
    const parts = both.map((polygon) => share([polygon]));
    expect(parts.reduce((x, y) => x + y, 0)).toBeCloseTo(share(both), 6);
    expect(containsPoint(both, middle)).toBe(true);
    expect(containsPoint(both, shifted)).toBe(true);
    expect(containsPoint(both, far)).toBe(false);
  });

  test("the engine's mask joins the answers' parts", () => {
    const mask = excludedBy(answered(radar("m", "no", far, 300)), border);
    const all = excludedArea([answered(radar("a", "no"))], border, [mask]);
    expect(containsPoint(all, middle)).toBe(true);
    expect(share(all)).toBeGreaterThan(share(mask));
    expect(containsPoint(all, far)).toBe(true);
  });

  test("the layers that are on decide what is hatched", () => {
    const q = excludedBy(answered(radar("a", "no")), border);
    const x = { questions: q, all: border };
    expect(shownExclusion(x, new Set(["eliminated", "questions"]))).toBe(
      border,
    );
    expect(shownExclusion(x, new Set(["questions"]))).toBe(q);
    expect(shownExclusion(x, new Set(["eliminated"]))).toBe(border);
    expect(shownExclusion(x, new Set())).toEqual([]);
  });
});

describe("what each answer would rule out", () => {
  test("radar: if yes the outside, if no the circle", () => {
    const [yes, no] = outcomeExclusions(radar("r", "yes"), border);
    expect(yes!.label).toBe("ifYes");
    expect(no!.label).toBe("ifNo");
    expect(containsPoint(yes!.excluded, far)).toBe(true);
    expect(containsPoint(yes!.excluded, middle)).toBe(false);
    expect(containsPoint(no!.excluded, middle)).toBe(true);
    expect(containsPoint(no!.excluded, far)).toBe(false);
  });

  test("the sides are named for the question", () => {
    const sites: DiagramSite[] = [
      { id: "a", name: "A", at: [middle[0] - 0.002, middle[1]] },
      { id: "b", name: "B", at: [middle[0] + 0.002, middle[1]] },
    ];
    const labels = (g: Parameters<typeof outcomeExclusions>[0]) =>
      outcomeExclusions(g, border).map((o) => o.label);
    expect(labels(measuringGeometry({
      id: "m",
      border,
      anchor: middle,
      sites,
      answer: "closer",
    }))).toEqual(["ifCloser", "ifFurther"]);
    expect(labels(thermometerGeometry({
      id: "t",
      border,
      start: sites[0]!.at,
      end: sites[1]!.at,
      answer: "hotter",
    }))).toEqual(["ifHotter", "ifColder"]);
    expect(labels(tentacleGeometry({
      id: "x",
      border,
      anchor: middle,
      radiusM: 600,
      options: sites,
      answer: null,
    }))).toEqual(["ifInReach", "ifOutOfReach"]);
  });

  test("a question with nothing to tell apart has no sides", () => {
    const g = askPointGeometry({
      id: "a",
      border,
      anchor: middle,
      category: "radar",
      variant: "radar",
    });
    expect(outcomeExclusions(g, border)).toEqual([]);
  });
});
