import { beforeAll, describe, expect, test } from "vitest";
import { km, mi } from "@jetlag/rules";
import { buildGoldenMap, type GoldenMap } from "../../test/golden/map.ts";
import { lcg } from "../test-support/synthetic.ts";
import {
  type AnswerExplanation,
  type AnswerInput,
  type AnswerMap,
  computeAnswer,
  prepareAnswerMap,
  RADAR_FIXED_IDS,
  type RadarFixedId,
  type SeekerPoint,
} from "./index.ts";
import type { Fix } from "../fix.ts";

// Coordinates below are "mdeg" (1/1000 degree) of the golden map layout, see
// test/golden/map.ts. The golden suite checks the answers themselves; these
// tests cover what it does not: explanation data, borderline flags, the
// unavailable reasons and properties.

const NOW = Temporal.Instant.from("2026-12-22T18:11:03Z");

let map: GoldenMap;
beforeAll(async () => {
  map = await buildGoldenMap();
});

function hiderAt(
  x: number,
  y: number,
  o: { accuracyM?: number; ageS?: number } = {},
): Fix {
  return {
    lon: x / 1000,
    lat: y / 1000,
    accuracyM: o.accuracyM ?? 5,
    fixAt: NOW.subtract({ seconds: o.ageS ?? 5 }),
  };
}

function seekerAt(x: number, y: number, accuracyM = 5): SeekerPoint {
  return { lon: x / 1000, lat: y / 1000, accuracyM };
}

const common = (h: Fix | null) => ({
  units: "metric" as const,
  now: NOW,
  hider: h,
});

function ask(question: string, a: SeekerPoint, h: Fix | null): AnswerInput {
  return { ...common(h), question, anchor: a } as AnswerInput;
}

function explanationOf<K extends AnswerExplanation["kind"]>(
  r: { explanation: AnswerExplanation },
  kind: K,
): Extract<AnswerExplanation, { kind: K }> {
  if (r.explanation.kind !== kind) throw new Error(`not a ${kind} explanation`);
  return r.explanation as Extract<AnswerExplanation, { kind: K }>;
}

function answered(map: AnswerMap, input: AnswerInput) {
  const r = computeAnswer(map, input);
  if (r.status !== "answer") throw new Error(`unavailable: ${r.reason}`);
  return r;
}

describe("location unavailable", () => {
  const a = seekerAt(0, 0);
  test("no fix", () => {
    expect(computeAnswer(map, ask("radar.r1", a, null))).toEqual({
      status: "location_unavailable",
      reason: "missing",
    });
  });
  test("stale, inaccurate, both", () => {
    const reason = (h: Fix) => {
      const r = computeAnswer(map, ask("radar.r1", a, h));
      return r.status === "location_unavailable" ? r.reason : "answer";
    };
    expect(reason(hiderAt(1, 0, { ageS: 61 }))).toBe("stale");
    expect(reason(hiderAt(1, 0, { accuracyM: 50.01 }))).toBe("inaccurate");
    expect(reason(hiderAt(1, 0, { ageS: 90, accuracyM: 80 }))).toBe("stale");
    expect(reason(hiderAt(1, 0, { ageS: 60, accuracyM: 50 }))).toBe("answer");
  });
  test("the fix is checked before a null answer", () => {
    const r = computeAnswer(
      map,
      ask(
        "measuring.aquarium",
        seekerAt(0, 300),
        hiderAt(1, 300, { ageS: 99 }),
      ),
    );
    expect(r.status).toBe("location_unavailable");
  });
});

describe("radar", () => {
  test("explanation carries rounded distance and the exact radius", () => {
    const r = answered(map, {
      ...common(hiderAt(4.0424, 0)),
      units: "imperial",
      question: "radar.r1",
      anchor: seekerAt(0, 0),
    });
    expect(r.answer).toBe("no");
    expect(r.explanation).toEqual({
      kind: "radar",
      distanceCm: 45000,
      radiusCm: 40233.6,
    });
    expect(r.marginCm).toBeCloseTo(4766.4, 6);
    expect(r.basis).toEqual({
      fixAt: NOW.subtract({ seconds: 5 }),
      accuracyM: 5,
    });
  });

  test("radar.choose takes the room's unit and rejects zero", () => {
    const base = {
      ...common(hiderAt(28.7461, 0)),
      units: "imperial" as const,
      question: "radar.choose" as const,
      anchor: seekerAt(0, 0),
    };
    expect(answered(map, { ...base, distance: mi(2) }).answer).toBe("yes");
    expect(answered(map, { ...base, distance: km(3) }).answer).toBe("no");
    expect(() => computeAnswer(map, { ...base, distance: km(0) })).toThrow(
      RangeError,
    );
  });

  test("a larger radius never turns yes into no", () => {
    const rand = lcg(7);
    for (const units of ["metric", "imperial"] as const) {
      for (let i = 0; i < 20; i++) {
        const h = hiderAt((rand() - 0.5) * 3000, (rand() - 0.5) * 3000);
        let seenYes = false;
        for (const q of RADAR_FIXED_IDS) {
          const r = answered(map, {
            ...common(h),
            units,
            question: q as RadarFixedId,
            anchor: seekerAt(0, 0),
          });
          if (r.answer === "yes") seenYes = true;
          else expect(seenYes, `${units} ${q}`).toBe(false);
        }
      }
    }
  });
});

describe("thermometer", () => {
  const thermo = (h: Fix, s: SeekerPoint, e: SeekerPoint) =>
    answered(map, {
      ...common(h),
      question: "thermometer.t1",
      start: s,
      end: e,
    });

  test("explanation and tie", () => {
    const r = thermo(hiderAt(0.5, 0), seekerAt(0, 0), seekerAt(1, 0));
    expect(r.answer).toBe("colder");
    expect(r.borderline).toBe(true);
    expect(r.marginCm).toBe(0);
    expect(r.explanation).toMatchObject({
      kind: "thermometer",
      startDistanceCm: 5566,
      endDistanceCm: 5566,
      startEndDistanceCm: 11132,
    });
  });

  test("borderline follows the distance to the bisector", () => {
    // S, E on the equator 1113 m apart; the bisector is the meridian x = 0.5.
    const s = seekerAt(0, 0);
    const e = seekerAt(10, 0);
    const near = thermo(hiderAt(5.02, 0, { accuracyM: 5 }), s, e);
    expect(near.answer).toBe("hotter");
    expect(near.marginCm! / 100).toBeCloseTo(2.2, 0); // 0.02 mdeg = 2.2 m
    expect(near.borderline).toBe(true);
    const far = thermo(hiderAt(5.1, 0, { accuracyM: 5 }), s, e);
    expect(far.borderline).toBe(false);
  });

  test("identical pins are borderline", () => {
    const r = thermo(hiderAt(3, 0), seekerAt(0, 0), seekerAt(0, 0));
    expect(r.answer).toBe("colder");
    expect(r.borderline).toBe(true);
  });
});

describe("matching admin divisions", () => {
  test("explanation names both divisions", () => {
    const r = answered(
      map,
      ask("matching.admin_1", seekerAt(-300, 200), hiderAt(300, 200)),
    );
    expect(r.answer).toBe("no");
    expect(r.explanation).toEqual({
      kind: "matching_division",
      level: 1,
      seeker: { id: "d1-a", name: "West Prefecture", tiedWith: [] },
      hider: { id: "d1-b", name: "East Prefecture", tiedWith: [] },
    });
    expect(r.borderline).toBe(false);
  });

  test("a boundary point reports the tie", () => {
    const r = answered(
      map,
      ask("matching.admin_1", seekerAt(300, 200), hiderAt(0, 300)),
    );
    expect(r.answer).toBe("no");
    expect(r.explanation).toMatchObject({
      hider: { id: "d1-a", tiedWith: ["d1-b"] },
    });
  });

  test("a corner shared by four divisions goes to the lowest id", () => {
    const r = answered(
      map,
      ask("matching.admin_2", seekerAt(-300, 200), hiderAt(0, 0)),
    );
    expect(r.answer).toBe("yes");
    expect(r.explanation).toMatchObject({
      hider: { id: "d2-a", tiedWith: ["d2-b", "d2-c", "d2-d"] },
    });
  });

  test("partial coverage: neither is null, one is no", () => {
    const neither = answered(
      map,
      ask("matching.admin_4", seekerAt(-700, 300), hiderAt(700, 300)),
    );
    expect(neither.answer).toBe("null");
    expect(neither.explanation).toMatchObject({ seeker: null, hider: null });
    const one = answered(
      map,
      ask("matching.admin_4", seekerAt(-50, 300), hiderAt(700, 300)),
    );
    expect(one.answer).toBe("no");
  });

  test("a point on the outer edge of a lone division is inside it", () => {
    // y = 200 is the south edge of d4-a and d4-b only; x = -50 is far from
    // the shared edge x = 0.
    const r = answered(
      map,
      ask("matching.admin_4", seekerAt(-50, 300), hiderAt(-50, 200)),
    );
    expect(r.answer).toBe("yes");
  });
});

describe("measuring", () => {
  test("point category explanation", () => {
    const r = answered(
      map,
      ask("measuring.museum", seekerAt(-212, 512), hiderAt(-210, 509)),
    );
    expect(r.answer).toBe("closer");
    expect(r.explanation).toMatchObject({
      kind: "measuring_distance",
      layer: "museum",
      seeker: { id: "mus-1", name: "Museum 1" },
      hider: { id: "mus-1", name: "Museum 1" },
    });
  });

  test("empty layer is null with no facts", () => {
    const r = answered(
      map,
      ask("measuring.high_speed_line", seekerAt(0, 300), hiderAt(0, 301)),
    );
    expect(r.answer).toBe("null");
    expect(r.borderline).toBe(false);
    expect(r.marginCm).toBeNull();
    expect(r.explanation).toMatchObject({ seeker: null, hider: null });
  });

  test("area distance is zero inside and names the water body", () => {
    const r = answered(
      map,
      ask("measuring.body_of_water", seekerAt(0, 300), hiderAt(-820, 310)),
    );
    expect(r.explanation).toMatchObject({
      hider: { id: "w-lake", name: "Mirror Lake", distanceCm: 0, at: null },
      seeker: { id: "w-sea", name: "Central Sea" },
    });
  });

  test("the island in Mirror Lake is land: distance to the shore", () => {
    const r = answered(
      map,
      ask("measuring.body_of_water", seekerAt(0, 300), hiderAt(-850, 330)),
    );
    const hider = (r.explanation as { hider: { distanceCm: number } }).hider;
    // 10 mdeg of latitude south, to the island's shore at y = 320.
    expect(hider.distanceCm).toBeGreaterThan(100_000);
    expect(hider.distanceCm).toBeLessThan(120_000);
  });

  test("line distance reports the nearest point", () => {
    const r = answered(
      map,
      ask("measuring.coastline", seekerAt(100, 250), hiderAt(400, 150)),
    );
    expect(r.explanation).toMatchObject({
      hider: { id: "coast-n", distanceCm: 0 },
      seeker: { id: "coast-n" },
    });
    const seeker = (r.explanation as {
      seeker: { at: { lon: number; lat: number } };
    }).seeker;
    expect(seeker.at.lon).toBeCloseTo(0.1, 5);
    expect(seeker.at.lat).toBeCloseTo(0.15, 3);
  });

  test("swapping the two positions flips closer and further", () => {
    const rand = lcg(11);
    let flips = 0;
    for (let i = 0; i < 40; i++) {
      const p: [number, number] = [
        (rand() - 0.5) * 3600,
        200 + rand() * 350,
      ];
      const q: [number, number] = [
        (rand() - 0.5) * 3600,
        200 + rand() * 350,
      ];
      const a = answered(
        map,
        ask("measuring.coastline", seekerAt(...p), hiderAt(...q)),
      );
      const b = answered(
        map,
        ask("measuring.coastline", seekerAt(...q), hiderAt(...p)),
      );
      const [da, db] = [a, b].map((r) =>
        (r.explanation as { hider: { distanceCm: number } }).hider.distanceCm
      );
      if (da !== db) {
        flips++;
        expect([a.answer, b.answer].sort()).toEqual(["closer", "further"]);
      }
    }
    expect(flips).toBeGreaterThan(30);
  });

  describe("sea level", () => {
    const sea = (a: SeekerPoint, h: Fix) =>
      answered(map, ask("measuring.sea_level", a, h));

    test("explanation has signed decimetres rounded to 0.1 m", () => {
      const r = sea(seekerAt(5, 300), hiderAt(-7, 300));
      expect(r.explanation).toEqual({
        kind: "measuring_elevation",
        seekerDm: 100,
        hiderDm: -140,
      });
      expect(r.answer).toBe("further");
      expect(r.marginCm).toBeNull();
    });

    test("borderline when the accuracy circle reaches the contour", () => {
      // 2 m of elevation per mdeg = 0.018 m per metre of position. At 5 m
      // accuracy the elevation moves by about 0.09 m.
      expect(sea(seekerAt(5, 300), hiderAt(5.04, 300)).borderline).toBe(true);
      expect(sea(seekerAt(5, 300), hiderAt(3, 300)).borderline).toBe(false);
      expect(sea(seekerAt(5, 300), hiderAt(8, 300)).borderline).toBe(false);
      // 50 m accuracy moves it by 0.9 m: 16.0 m vs 10.0 m is still clear.
      expect(
        sea(seekerAt(5, 300), hiderAt(8, 300, { accuracyM: 50 })).borderline,
      ).toBe(false);
      expect(
        sea(seekerAt(5, 300), hiderAt(5.3, 300, { accuracyM: 50 })).borderline,
      ).toBe(true);
    });

    test("seeker accuracy counts too", () => {
      const clear = sea(seekerAt(5, 300, 5), hiderAt(5.2, 300));
      const wide = sea(seekerAt(5, 300, 50), hiderAt(5.2, 300));
      expect(clear.borderline).toBe(false);
      expect(wide.borderline).toBe(true);
    });

    test("a DEM without data throws", () => {
      const noData: AnswerMap = {
        ...map,
        dem: { elevationM: () => NaN },
      };
      expect(() =>
        computeAnswer(
          noData,
          ask("measuring.sea_level", seekerAt(0, 0), hiderAt(0, 0)),
        )
      ).toThrow(RangeError);
    });
  });
});

describe("matching nearest point feature", () => {
  test("explanation names both nearest features", () => {
    const r = answered(
      map,
      ask("matching.zoo", seekerAt(588, 252), hiderAt(594, 258)),
    );
    expect(r.answer).toBe("yes");
    expect(r.explanation).toMatchObject({
      kind: "matching_nearest",
      layer: "zoo",
      seeker: { id: "zoo-1", name: "Zoo 1" },
      hider: { id: "zoo-1", name: "Zoo 1" },
    });
  });

  test("an empty category is null with no nearest features", () => {
    const r = answered(
      map,
      ask("matching.aquarium", seekerAt(0, 300), hiderAt(-700, 400)),
    );
    expect(r.answer).toBe("null");
    expect(r.explanation).toMatchObject({ seeker: null, hider: null });
  });

  test("borderline when the hider is near the edge of its cell", () => {
    // On the bisector x = cx: margin 0.
    const r = answered(
      map,
      ask("matching.zoo", seekerAt(588, 252), hiderAt(600, 255)),
    );
    expect(r.marginCm).toBeCloseTo(0, 0);
    expect(r.borderline).toBe(true);
    const far = answered(
      map,
      ask("matching.zoo", seekerAt(588, 252), hiderAt(594, 258)),
    );
    expect(far.borderline).toBe(false);
  });
});

describe("matching landmass", () => {
  test("a point on water reports the distance to the landmass it snapped to", () => {
    const r = answered(
      map,
      ask("matching.landmass", seekerAt(0, 300), hiderAt(0, -100)),
    );
    expect(r.answer).toBe("no");
    expect(r.explanation).toMatchObject({
      kind: "matching_landmass",
      seeker: { id: "lm-a", distanceCm: 0, tiedWith: [] },
      hider: { id: "lm-b", name: "South land" },
    });
    const e = explanationOf(r, "matching_landmass");
    // 50 mdeg of latitude.
    const cm = e.hider!.distanceCm;
    expect(cm).toBeGreaterThan(552_000);
    expect(cm).toBeLessThan(554_000);
  });

  test("an empty layer is null", () => {
    const empty: AnswerMap = {
      ...map,
      layers: { ...map.layers, landmass: [] },
    };
    const r = answered(
      empty,
      ask("matching.landmass", seekerAt(0, 300), hiderAt(0, -300)),
    );
    expect(r.answer).toBe("null");
  });
});

describe("matching street", () => {
  const way = (
    id: string,
    name: string | undefined,
    line: [number, number][],
  ) => ({
    id,
    ...(name === undefined ? {} : { name }),
    line,
  });

  test("explanation names the street entity and its ways", () => {
    const r = answered(
      map,
      ask("matching.street_or_path", seekerAt(1020, 302), hiderAt(1080, 298)),
    );
    expect(r.answer).toBe("yes");
    expect(r.explanation).toMatchObject({
      kind: "matching_street",
      seeker: {
        id: "way-01",
        name: "Jet Lag St",
        wayIds: ["way-01", "way-02"],
      },
      hider: { id: "way-01", wayIds: ["way-01", "way-02"] },
    });
  });

  test("unnamed streets split at intersections and keep their portion id", () => {
    const r = answered(
      map,
      ask("matching.street_or_path", seekerAt(1020, 402), hiderAt(1080, 398)),
    );
    expect(r.answer).toBe("no");
    expect(r.explanation).toMatchObject({
      seeker: { id: "way-06#0", name: null, wayIds: ["way-06"] },
      hider: { id: "way-06#1", name: null },
    });
  });

  test("unnamed ways that only meet end to end are one street", () => {
    const streets = [
      way("a", undefined, [[1, 1], [1.001, 1]]),
      way("b", undefined, [[1.001, 1], [1.002, 1]]),
    ];
    const r = answered(
      { ...map, streets },
      ask(
        "matching.street_or_path",
        seekerAt(1000.2, 1000),
        hiderAt(1001.7, 1000),
      ),
    );
    expect(r.answer).toBe("yes");
  });

  test("an unnamed way meeting a named way is a different street", () => {
    const streets = [
      way("a", "Main St", [[1, 1], [1.001, 1]]),
      way("b", undefined, [[1.001, 1], [1.002, 1]]),
    ];
    const r = answered(
      { ...map, streets },
      ask(
        "matching.street_or_path",
        seekerAt(1000.2, 1000),
        hiderAt(1001.7, 1000),
      ),
    );
    expect(r.answer).toBe("no");
  });

  test("no streets is null", () => {
    const r = answered(
      { ...map, streets: [] },
      ask("matching.street_or_path", seekerAt(1020, 302), hiderAt(1080, 298)),
    );
    expect(r.answer).toBe("null");
    expect(r.explanation).toMatchObject({ seeker: null, hider: null });
  });
});

describe("station-based matching", () => {
  const base = { ...common(null) };

  test("answers without a hider fix and reports no basis", () => {
    const r = answered(map, {
      ...base,
      question: "matching.station_name_length",
      hiderStation: "st-b",
      seekerStation: "st-d",
    });
    expect(r.answer).toBe("no");
    expect(r.basis).toBeNull();
    expect(r.borderline).toBe(false);
    expect(r.explanation).toEqual({
      kind: "matching_station_name_length",
      seeker: { id: "st-d", name: "Stadelhofen", nameLength: 11 },
      hider: { id: "st-b", name: "Zürich HB", nameLength: 9 },
    });
  });

  test("a transit line explanation lists the whole pattern with stop flags", () => {
    const r = answered(map, {
      ...base,
      question: "matching.transit_line",
      hiderStation: "st-b",
      pattern: 1,
    });
    expect(r.answer).toBe("no");
    expect(r.explanation).toMatchObject({
      kind: "matching_transit_line",
      line: { id: "s1", name: "S1" },
      headsign: "Bad-Ragaz",
      hider: { id: "st-b", name: "Zürich HB" },
      hiderStops: false,
    });
    const e = explanationOf(r, "matching_transit_line");
    expect(e.stops.map((x) => `${x.id}:${x.stops ? 1 : 0}`)).toEqual([
      "st-a:1",
      "st-b:0",
      "st-c:1",
      "st-d:0",
      "st-e:1",
    ]);
  });

  test("unknown stations and patterns are refused", () => {
    expect(() =>
      computeAnswer(map, {
        ...base,
        question: "matching.station_name_length",
        hiderStation: "nope",
        seekerStation: "st-d",
      })
    ).toThrow(RangeError);
    expect(() =>
      computeAnswer(map, {
        ...base,
        question: "matching.transit_line",
        hiderStation: "st-b",
        pattern: 99,
      })
    ).toThrow(RangeError);
  });
});

describe("tentacle", () => {
  test("explanation carries the candidates and the hider's nearest", () => {
    // Museum kit centre (-200, 510): A at the centre.
    const r = answered(
      map,
      ask("tentacle.museums", seekerAt(-200, 510), hiderAt(-206, 512)),
    );
    expect(r.answer).toEqual({ place: "mus-1" });
    expect(r.explanation).toMatchObject({
      kind: "tentacle",
      layer: "museum",
      radiusCm: 200_000,
      nearest: { id: "mus-1", name: "Museum 1" },
    });
    const e = explanationOf(r, "tentacle");
    // mus-1, mus-2 (1113 m) and mus-4 (1935 m) are within 2 km; mus-3 is not.
    expect(e.candidates.map((c) => c.id)).toEqual(["mus-1", "mus-2", "mus-4"]);
  });

  test("out of reach still lists the candidates but names no nearest", () => {
    const r = answered(
      map,
      ask("tentacle.museums", seekerAt(-200, 510), hiderAt(-170, 510)),
    );
    expect(r.answer).toBe("not_within_reach");
    expect(r.explanation).toMatchObject({ kind: "tentacle", nearest: null });
    const e = explanationOf(r, "tentacle");
    expect(e.candidates).toHaveLength(3);
  });

  test("borderline when the hider is near the edge of the circle", () => {
    const near = answered(
      map,
      ask("tentacle.museums", seekerAt(-200, 510), hiderAt(-200, 528.08)),
    );
    expect(near.borderline).toBe(true);
    const clear = answered(
      map,
      ask("tentacle.museums", seekerAt(-200, 510), hiderAt(-206, 512)),
    );
    expect(clear.borderline).toBe(false);
  });

  test("metro lines: candidates are lines, one entry each", () => {
    const r = answered(
      map,
      ask("tentacle.metro_lines", seekerAt(0, 300), hiderAt(140, 300)),
    );
    expect(r.answer).toEqual({ place: "m2" });
    const e = explanationOf(r, "tentacle");
    expect(e.candidates.map((c) => c.id)).toEqual(["m1", "m2"]);
  });
});

describe("engine", () => {
  test("indexes are built once per map object", () => {
    expect(prepareAnswerMap(map)).toBe(prepareAnswerMap(map));
  });

  test("a rebuilt map gives the same results", async () => {
    const other = await buildGoldenMap();
    const input = ask(
      "measuring.coastline",
      seekerAt(100, 250),
      hiderAt(-500, 200),
    );
    const strip = (r: ReturnType<typeof computeAnswer>) => JSON.stringify(r);
    expect(strip(computeAnswer(other, input))).toBe(
      strip(computeAnswer(map, input)),
    );
  });

  test("photo questions are refused", () => {
    expect(() =>
      computeAnswer(map, ask("photo.sky", seekerAt(0, 0), hiderAt(0, 0)))
    ).toThrow(RangeError);
  });

  test("invalid coordinates", () => {
    // An invalid hider fix is not usable; an invalid seeker anchor is refused.
    expect(
      computeAnswer(
        map,
        ask("radar.r1", seekerAt(0, 0), { ...hiderAt(0, 0), lat: 91 }),
      ),
    ).toEqual({ status: "location_unavailable", reason: "invalid" });
    expect(() =>
      computeAnswer(
        map,
        ask("radar.r1", { lon: 0, lat: 91, accuracyM: 5 }, hiderAt(0, 0)),
      )
    ).toThrow(RangeError);
  });
});
