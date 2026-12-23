// Curse conditions and classifiers (GEO-05). The fixture table is shared
// with the Deno determinism test; the tests below cover what a table row
// cannot: exact distances of the meridian cases, the catalog, and properties.
import { beforeAll, describe, expect, test } from "vitest";
import { ALL_CARDS, cardDef } from "@jetlag/rules";
import {
  evaluateCurseConditions,
  EVALUATED_CONDITIONS,
  GAME_STATE_CONDITIONS,
  hasStreetLayer,
  nearestNamedStreet,
  nearestOfLayer,
  suggestPatterns,
} from "../../src/conditions/index.ts";
import type { ConditionMap } from "../../src/conditions/index.ts";
import { vincentyM } from "../golden/reference.ts";
import { ALL_CASES } from "./cases.ts";
import { ctx, direct, fixAt, one, walk } from "./helpers.ts";
import { buildConditionsMap } from "./map.ts";

let map: ConditionMap;
beforeAll(async () => {
  map = await buildConditionsMap();
});

describe("fixtures", () => {
  test("case ids are unique", () => {
    const ids = ALL_CASES.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
  for (const c of ALL_CASES) {
    test(c.id, () => {
      expect(JSON.parse(JSON.stringify(c.run(map)))).toEqual(c.expected);
    });
  }
});

describe("meridian cases are placed at the stated distance", () => {
  // The cases place a seeker `d` metres from a meridian along the
  // perpendicular geodesic. Vincenty is independent of GeographicLib.
  test("Direct and Vincenty agree on 299.5 m", () => {
    const foot = { lon: -0.8, lat: 0.33 };
    const p = direct(foot, 90, 299.5);
    const e7 = (v: number) => Math.round(v * 1e7) as number;
    const d = vincentyM([e7(foot.lon), e7(foot.lat)], [e7(p.lon), e7(p.lat)]);
    expect(d).toBeCloseTo(299.5, 1);
  });

  test("Water Weight distance is the stated one, within quantization", () => {
    const card = cardDef("curse_water_weight")!;
    for (const d of [299.5, 300.5]) {
      const [r] = evaluateCurseConditions(
        map,
        card,
        ctx({
          units: "metric",
          seekers: [one("s1", direct({ lon: -0.8, lat: 0.33 }, 90, d))],
        }),
      );
      if (r!.outcome.check !== "computed") throw new Error("not computed");
      expect(r!.outcome.seekers[0]!.distanceCm).toBeGreaterThanOrEqual(
        d * 100 - 3,
      );
      expect(r!.outcome.seekers[0]!.distanceCm).toBeLessThanOrEqual(
        d * 100 + 3,
      );
      expect(r!.outcome.seekers[0]!.featureId).toBe("w-lake");
    }
  });

  test("Curious Explorer names the nearest museum", () => {
    const [, r] = evaluateCurseConditions(
      map,
      cardDef("x_curse_curious_explorer")!,
      ctx({
        units: "metric",
        seekers: [one("s1", direct({ lon: -0.19, lat: 0.51 }, 90, 999.5))],
      }),
    );
    if (r!.outcome.check !== "computed") throw new Error("not computed");
    expect(r!.outcome.seekers[0]!.featureId).toBe("mus-2");
  });
});

describe("the catalog", () => {
  test("every computed or classifier condition of a card is handled", () => {
    const unhandled: string[] = [];
    for (const card of ALL_CARDS) {
      for (const cost of card.costs) {
        if (cost.type !== "condition" || cost.check === "asserted") continue;
        if (
          !EVALUATED_CONDITIONS.has(cost.id) &&
          !GAME_STATE_CONDITIONS.has(cost.id)
        ) unhandled.push(`${card.id}:${cost.id}`);
      }
    }
    expect(unhandled).toEqual([]);
  });

  test("every curse evaluates without throwing, with or without inputs", () => {
    for (const card of ALL_CARDS) {
      if (card.kind !== "curse") continue;
      for (const units of ["metric", "imperial"] as const) {
        for (const size of ["S", "M", "L"] as const) {
          const full = ctx({
            units,
            size,
            hider: fixAt({ lon: 0, lat: 0.3 }),
            seekers: [one("s1", { lon: 0.01, lat: 0.3 })],
            destination: { lon: 0.02, lat: 0.3 },
            zone: {
              center: { lat: 0.3, lon: 0 },
              baseRadius: {
                imperial: { unit: "mi", value: 0.25 },
                metric: { unit: "m", value: 500 },
              },
              radiusFactor: 1,
            },
            pattern: 0,
          });
          const empty = ctx({ units, size });
          for (const c of [full, empty]) {
            const results = evaluateCurseConditions(map, card, c);
            const asserted = card.costs.filter((x) =>
              x.type === "condition" && x.check === "asserted"
            ).length;
            expect(results.length).toBeGreaterThanOrEqual(asserted);
          }
        }
      }
    }
  });

  test("an asserted catalog condition is never promoted to computed", () => {
    for (const card of ALL_CARDS) {
      if (card.kind !== "curse") continue;
      const results = evaluateCurseConditions(
        map,
        card,
        ctx({
          units: "metric",
          hider: fixAt({ lon: 0, lat: 0.3 }),
          seekers: [one("s1", { lon: 0.01, lat: 0.3 })],
        }),
      );
      for (const r of results) {
        const cost = card.costs.find((c) =>
          c.type === "condition" && c.id === r.id
        );
        if (cost?.type === "condition" && cost.check === "asserted") {
          expect(r.outcome.check, `${card.id}:${r.id}`).toBe("asserted");
        }
      }
    }
  });

  test("Shrewd Critic stays asserted: the map holds no ratings", () => {
    const results = evaluateCurseConditions(
      map,
      cardDef("x_curse_shrewd_critic")!,
      ctx({ units: "metric", seekers: [one("s1", { lon: 0, lat: 0 })] }),
    );
    expect(results.map((r) => [r.id, r.outcome.check])).toEqual([
      ["seekers_off_transit", "classifier"],
      ["seekers_near_rated_place", "asserted"],
    ]);
  });
});

describe("layers", () => {
  test("nearest of a point category and of the water layer", () => {
    expect(nearestOfLayer(map, "bridge", { lon: -1.0, lat: 0.001 }))
      .toMatchObject({
        id: "br-1",
        name: "Bridge 1",
      });
    expect(nearestOfLayer(map, "aquarium", { lon: 0, lat: 0 })).toBeNull();
    expect(nearestOfLayer(map, "body_of_water", { lon: -0.88, lat: 0.31 }))
      .toMatchObject({ id: "w-lake", distanceCm: 0 });
    expect(() => nearestOfLayer(map, "street", { lon: 0, lat: 0 })).toThrow(
      RangeError,
    );
  });

  test("named streets ignore unnamed ways", () => {
    expect(hasStreetLayer(map)).toBe(true);
    const hit = nearestNamedStreet(map, { lon: 1.025, lat: 0.4 });
    expect(hit).toMatchObject({ id: "way-04", name: "Jet Lag St" });
  });
});

describe("properties", () => {
  test("a seeker moving away never turns a 'far from hider' cross into a tick", () => {
    const card = cardDef("x_curse_landline")!;
    let seenPass = false;
    for (let k = 0; k <= 1_500_000; k += 50_000) {
      const [r] = evaluateCurseConditions(
        map,
        card,
        ctx({
          units: "metric",
          hider: fixAt({ lon: 0, lat: 0 }),
          seekers: [one("s1", { lon: k / 1e7, lat: 0 })],
        }),
      );
      if (r!.outcome.check !== "computed") throw new Error("not computed");
      if (r!.outcome.pass) seenPass = true;
      else expect(seenPass).toBe(false);
    }
    expect(seenPass).toBe(true);
  });

  test("the suggested pattern fits progress equals distance travelled", () => {
    const fits = suggestPatterns(
      map,
      walk({ lon: -0.07, lat: 0.3 }, 90, 20, 40, 0, 10),
    );
    expect(fits.map((f) => f.pattern)).toEqual([0, 1]);
    for (const f of fits) expect(f.progressM).toBeCloseTo(800, 0);
  });

  test("results do not depend on the order of seekers", () => {
    const card = cardDef("x_curse_landline")!;
    const a = one("a", { lon: 0.08, lat: 0 });
    const b = one("b", { lon: 0.09, lat: 0 });
    const run = (seekers: typeof a[]) =>
      evaluateCurseConditions(
        map,
        card,
        ctx({ units: "metric", hider: fixAt({ lon: 0, lat: 0 }), seekers }),
      );
    expect(run([a, b])).toEqual(run([b, a]));
  });
});
