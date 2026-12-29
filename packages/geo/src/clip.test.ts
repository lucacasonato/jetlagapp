import { describe, expect, test } from "vitest";
import { ClipArea, type ClipShape } from "./clip.ts";

// A 0.1 degree square near Monaco, with a square cut-out in the middle, and an
// exclusion zone in its north-east corner.
const SQUARE: ClipShape = {
  mode: "add",
  ring: [[7.4, 43.7], [7.5, 43.7], [7.5, 43.8], [7.4, 43.8]],
};
const HOLE: ClipShape = {
  mode: "subtract",
  ring: [[7.44, 43.74], [7.46, 43.74], [7.46, 43.76], [7.44, 43.76]],
};
const ZONE = {
  id: "zone-1",
  ring: [[7.47, 43.77], [7.49, 43.77], [7.49, 43.79], [7.47, 43.79]] as const,
};
const BBOX = [7.4, 43.7, 7.5, 43.8] as const;

const area = (
  options: Partial<ConstructorParameters<typeof ClipArea>[0]> = {},
) =>
  new ClipArea({
    bbox: BBOX,
    shapes: [SQUARE, HOLE],
    exclusions: [ZONE],
    ...options,
  });

describe("the border", () => {
  test("a cut-out is a hole in the border", () => {
    const a = area();
    expect(a.drawn).toBe(true);
    expect(a.border).toHaveLength(1);
    expect(a.border[0]).toHaveLength(2);
    expect(a.inBorder(7.42, 43.72)).toBe(true);
    expect(a.inBorder(7.45, 43.75)).toBe(false);
    expect(a.inBorder(7.55, 43.75)).toBe(false);
  });

  test("shapes are joined, then cut-outs taken out of the join", () => {
    const a = new ClipArea({
      bbox: [7.4, 43.7, 7.6, 43.8],
      shapes: [
        SQUARE,
        {
          mode: "add",
          ring: [[7.5, 43.7], [7.6, 43.7], [7.6, 43.8], [7.5, 43.8]],
        },
        // A cut-out across the seam of the two squares.
        {
          mode: "subtract",
          ring: [[7.49, 43.72], [7.51, 43.72], [7.51, 43.74], [7.49, 43.74]],
        },
      ],
    });
    expect(a.inBorder(7.55, 43.75)).toBe(true);
    expect(a.inBorder(7.5, 43.73)).toBe(false);
    expect(a.inBorder(7.5, 43.78)).toBe(true);
  });

  test("the area is the polygon's, minus its holes", () => {
    const whole = new ClipArea({ bbox: BBOX, shapes: [SQUARE] }).areaM2;
    const holed = area().areaM2;
    expect(whole).toBeGreaterThan(70e6);
    expect(whole).toBeLessThan(90e6);
    // The cut-out is 0.02 by 0.02 degrees, a quarter of 0.04 of the square.
    expect(holed / whole).toBeCloseTo(0.96, 2);
  });

  test("distance to the border is 0 inside and measured to the nearest edge outside", () => {
    const a = area();
    expect(a.distanceToBorderM(7.42, 43.72)).toBe(0);
    // 0.001 degrees east of the east edge: about 80 m at this latitude.
    const d = a.distanceToBorderM(7.501, 43.75);
    expect(d).toBeGreaterThan(75);
    expect(d).toBeLessThan(85);
    // Into the cut-out: the distance is to the hole's edge.
    const hole = a.distanceToBorderM(7.4405, 43.75);
    expect(hole).toBeGreaterThan(35);
    expect(hole).toBeLessThan(45);
    expect(a.distanceToBorderM(7.6, 43.75, 100)).toBe(Infinity);
  });

  test("distance to the border's edge is the same inside and outside", () => {
    const a = area();
    // 0.001 degrees from the west edge, inside and outside.
    const inside = a.distanceToEdgeM(7.401, 43.72);
    const outside = a.distanceToEdgeM(7.399, 43.72);
    expect(inside).toBeGreaterThan(75);
    expect(inside).toBeLessThan(85);
    expect(outside).toBeCloseTo(inside, 0);
    expect(a.distanceToEdgeM(7.42, 43.72, 50)).toBe(Infinity);
  });

  test("without shapes the border is the box", () => {
    const a = new ClipArea({ bbox: BBOX });
    expect(a.drawn).toBe(false);
    expect(a.invalid).toBe(false);
    expect(a.stationPlace(7.45, 43.75)).toBe("in");
    expect(a.clipLine([[7.39, 43.75], [7.51, 43.75]])).toEqual([
      [[7.4, 43.75], [7.5, 43.75]],
    ]);
  });

  test("shapes that join to nothing fall back to the box and say so", () => {
    const a = new ClipArea({
      bbox: BBOX,
      shapes: [{
        mode: "subtract",
        ring: [[7.4, 43.7], [7.5, 43.7], [7.5, 43.8]],
      }],
    });
    expect(a.drawn).toBe(false);
    expect(a.invalid).toBe(true);
  });
});

describe("stations", () => {
  test("inside the border, outside the border, in a cut-out and in an exclusion zone", () => {
    const a = area();
    expect(a.stationPlace(7.42, 43.72)).toBe("in");
    expect(a.stationPlace(7.55, 43.75)).toBe("outside");
    expect(a.stationPlace(7.45, 43.75)).toBe("outside");
    expect(a.stationPlace(7.48, 43.78)).toBe("excluded");
  });

  test("an exclusion zone outside the border cannot hold a station that is outside", () => {
    const a = area({
      exclusions: [{
        id: "z",
        ring: [[7.44, 43.74], [7.46, 43.74], [7.45, 43.76]],
      }],
    });
    // The cut-out is outside first.
    expect(a.stationPlace(7.45, 43.745)).toBe("outside");
  });
});

describe("features", () => {
  test("features in an exclusion zone count by default", () => {
    const a = area();
    expect(a.hasFeatureAt(7.48, 43.78)).toBe(true);
    expect(a.hasFeatureAt(7.45, 43.75)).toBe(false);
    expect(a.hasFeatureAt(7.55, 43.75)).toBe(false);
  });

  test("they do not when the map says so", () => {
    const a = area({ featuresInExclusionsCount: false });
    expect(a.hasFeatureAt(7.48, 43.78)).toBe(false);
    expect(a.hasFeatureAt(7.42, 43.72)).toBe(true);
    // The border itself still holds the zone.
    expect(a.inBorder(7.48, 43.78)).toBe(true);
    expect(a.featureArea).not.toBe(a.border);
  });
});

describe("lines", () => {
  test("a line across the hole is cut in two", () => {
    const parts = area().clipLine([[7.41, 43.75], [7.49, 43.75]]);
    expect(parts).toHaveLength(2);
    expect(parts[0]![0]).toEqual([7.41, 43.75]);
    expect(parts[0]!.at(-1)![0]).toBeCloseTo(7.44, 9);
    expect(parts[1]![0]![0]).toBeCloseTo(7.46, 9);
    expect(parts[1]!.at(-1)).toEqual([7.49, 43.75]);
  });

  test("a line that leaves the border is cut at the border", () => {
    const parts = area().clipLine([[7.45, 43.72], [7.6, 43.72]]);
    expect(parts).toHaveLength(1);
    expect(parts[0]!.at(-1)![0]).toBeCloseTo(7.5, 9);
  });

  test("a line along the border stays", () => {
    const parts = area().clipLine([[7.4, 43.7], [7.4, 43.8]]);
    expect(parts).toHaveLength(1);
    expect(parts[0]).toEqual([[7.4, 43.7], [7.4, 43.8]]);
  });

  test("a line outside has nothing left", () => {
    expect(area().clipLine([[7.6, 43.7], [7.7, 43.8]])).toEqual([]);
  });

  test("a bent line keeps its vertices inside", () => {
    const parts = area().clipLine([[7.41, 43.71], [7.42, 43.72], [
      7.43,
      43.71,
    ]]);
    expect(parts).toEqual([[[7.41, 43.71], [7.42, 43.72], [7.43, 43.71]]]);
  });

  test("an exclusion zone cuts lines only when its features do not count", () => {
    const line = [[7.46, 43.78], [7.495, 43.78]] as const;
    expect(area().clipLine(line)).toEqual([[...line.map((p) => [...p])]]);
    const cut = area({ featuresInExclusionsCount: false }).clipLine(line);
    // The part before the zone, and the part after it.
    expect(cut).toHaveLength(2);
    expect(cut[0]!.at(-1)![0]).toBeCloseTo(7.47, 9);
    expect(cut[1]![0]![0]).toBeCloseTo(7.49, 9);
  });
});
