// Golden tests (GEO-02).
//
// Part 1 checks the golden data itself (map validity, coverage, the distances
// quoted in the expectations, and the pure-distance answers against an
// independent reference). These run now.
//
// Part 2 runs every case against `computeAnswer`. It is skipped until GEO-03
// and GEO-04 provide the function.
import { describe, expect, test } from "vitest";
import { QUESTIONS } from "../../../rules/src/catalog/questions.ts";
import { GOLDEN_CASES } from "./expectations.ts";
import { buildGoldenMap, type GoldenMap, PATTERN, STATIONS } from "./map.ts";
import { equatorDistanceCm, vincentyM } from "./reference.ts";
import {
  ALL_QUESTION_IDS,
  type AnswerInput,
  type AnswerResult,
  type ComputeAnswer,
  FIX_MAX_ACCURACY_M,
  FIX_MAX_AGE,
  type GoldenCase,
  type PointE7,
} from "./types.ts";

// TODO(GEO-03): import `computeAnswer` from `@jetlag/geo` and delete this
// stub. GEO-04 extends the same function to the remaining variants. Adapt the
// golden map (layers, streets, DEM stand-ins in map.ts) to the real reader's
// input if its signature differs.
const computeAnswer = undefined as ComputeAnswer | undefined;

const family = (c: GoldenCase) => c.input.question.split(".")[0]!;
const byQuestion = (q: string) =>
  GOLDEN_CASES.filter((c) => c.input.question === q);

function usable(input: AnswerInput): boolean {
  const h = input.hider;
  if (h === null) return false;
  const age = Temporal.Duration.from(h.age);
  return Temporal.Duration.compare(age, Temporal.Duration.from(FIX_MAX_AGE)) <=
      0 &&
    h.accuracyM <= FIX_MAX_ACCURACY_M;
}

const STATION_BASED = new Set([
  "matching.station_name_length",
  "matching.transit_line",
]);

describe("golden data", () => {
  let map: GoldenMap;
  test("the map is a valid MAP-01 bundle", async () => {
    map = await buildGoldenMap();
    expect(map.bundle.stations.id.length).toBe(STATIONS.length);
    expect(map.bundle.patterns.line.length).toBe(Object.keys(PATTERN).length);
  });

  test("question ids match the rules catalog", () => {
    const computed = QUESTIONS.filter((q) => q.answerSource === "computed").map(
      (q) => q.id,
    );
    expect([...ALL_QUESTION_IDS].sort()).toEqual([...computed].sort());
    for (const c of GOLDEN_CASES) expect(computed).toContain(c.input.question);
  });

  test("case ids are unique", () => {
    const ids = GOLDEN_CASES.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  test("every question variant has at least one case", () => {
    const missing = ALL_QUESTION_IDS.filter((q) => byQuestion(q).length === 0);
    expect(missing).toEqual([]);
  });

  test("radar variants are covered in both unit systems", () => {
    for (let i = 1; i <= 9; i++) {
      const cases = byQuestion(`radar.r${i}`);
      expect(new Set(cases.map((c) => c.input.units)), `radar.r${i}`).toEqual(
        new Set(["metric", "imperial"]),
      );
    }
  });

  test("tie, boundary, null and fix cases exist for every family", () => {
    const need: Record<string, string[]> = {
      radar: ["boundary", "borderline", "fix", "paired-units"],
      thermometer: ["tie", "fix"],
      matching: ["tie", "boundary", "null", "fix"],
      measuring: ["tie", "boundary", "null", "fix", "borderline"],
      tentacle: [
        "tie",
        "boundary",
        "null",
        "fix",
        "paired-units",
        "open-semantic",
      ],
    };
    for (const [fam, tags] of Object.entries(need)) {
      for (const tag of tags) {
        expect(
          GOLDEN_CASES.some((c) =>
            family(c) === fam && c.tags.includes(tag as never)
          ),
          `${fam} needs a "${tag}" case`,
        ).toBe(true);
      }
    }
  });

  test("every answer kind is exercised", () => {
    const kinds: Record<string, Set<string>> = {};
    for (const c of GOLDEN_CASES) {
      const k = (kinds[family(c)] ??= new Set());
      if (c.expected.status === "location_unavailable") {
        k.add("location_unavailable");
      } else {k.add(
          typeof c.expected.answer === "string" ? c.expected.answer : "place",
        );}
    }
    expect(kinds["radar"]).toEqual(
      new Set(["yes", "no", "location_unavailable"]),
    );
    expect(kinds["thermometer"]).toEqual(
      new Set(["hotter", "colder", "location_unavailable"]),
    );
    expect(kinds["matching"]).toEqual(
      new Set(["yes", "no", "null", "location_unavailable"]),
    );
    expect(kinds["measuring"]).toEqual(
      new Set(["closer", "further", "null", "location_unavailable"]),
    );
    expect(kinds["tentacle"]).toEqual(
      new Set(["place", "not_within_reach", "null", "location_unavailable"]),
    );
  });

  test("open-semantic and inferred cases carry a note", () => {
    for (const c of GOLDEN_CASES) {
      if (c.tags.includes("open-semantic") || c.tags.includes("inferred")) {
        expect(c.note, c.id).toBeTruthy();
      }
    }
  });

  test("station and pattern references exist", () => {
    const ids = new Set(STATIONS.map((s) => s.id));
    for (const c of GOLDEN_CASES) {
      const i = c.input;
      if (i.question === "matching.station_name_length") {
        expect(ids.has(i.hiderStation) && ids.has(i.seekerStation), c.id).toBe(
          true,
        );
      }
      if (i.question === "matching.transit_line") {
        expect(ids.has(i.hiderStation), c.id).toBe(true);
        expect(i.pattern).toBeLessThan(Object.keys(PATTERN).length);
      }
    }
  });

  test("station name lengths in the cases match the bundle", () => {
    const len = (id: string) =>
      map.bundle.stations.nameLength[map.bundle.stations.id.indexOf(id)];
    expect(len("st-a")).toBe(15);
    expect(len("st-b")).toBe(9);
    expect(len("st-c")).toBe(9);
    expect(len("st-d")).toBe(11);
    expect(len("st-e")).toBe(9);
    expect(len("st-f")).toBe(11);
    expect(len("st-g")).toBe(3);
    expect(len("st-h")).toBe(3);
  });

  test("fix usability expectations are consistent in every case", () => {
    for (const c of GOLDEN_CASES) {
      if (STATION_BASED.has(c.input.question)) continue;
      expect(c.expected.status === "answer", c.id).toBe(usable(c.input));
    }
  });

  test("distances quoted in the expectations match an independent reference", () => {
    const bad: string[] = [];
    for (const c of GOLDEN_CASES) {
      for (const k of c.checks ?? []) {
        const got = vincentyM(k.from, k.to);
        const tol = k.tolM ?? 0.5;
        if (Math.abs(got - k.meters) > tol) {
          bad.push(
            `${c.id}: quoted ${k.meters} m, reference ${got.toFixed(3)} m`,
          );
        }
      }
    }
    expect(bad).toEqual([]);
  });

  test("the reference agrees with the exact equatorial formula", () => {
    for (const k of [44916, 179663, 898315, 7186522, 14417960]) {
      const cm = Math.round(vincentyM([0, 0], [k, 0]) * 100);
      expect(cm).toBe(equatorDistanceCm(0, k));
    }
  });

  // Radar and thermometer depend on distances only, so they can be re-derived
  // independently here without a map. This catches typos in the hand-written
  // answers, including the exact-boundary ones.
  const cm = (a: PointE7, b: PointE7) => Math.round(vincentyM(a, b) * 100);
  const radarCm = (c: GoldenCase): number => {
    const i = c.input;
    if (i.question === "radar.choose") {
      const f = { m: 1, km: 1000, ft: 0.3048, mi: 1609.344 }[i.distance.unit];
      return Math.round(i.distance.value * f * 100);
    }
    const q = QUESTIONS.find((x) => x.id === i.question)!;
    const p = (q.param as {
      imperial: { unit: string; value: number };
      metric: { unit: string; value: number };
    })[i.units];
    const f = { m: 1, km: 1000, mi: 1609.344 }[p.unit as "m" | "km" | "mi"];
    return Math.round(p.value * f * 100);
  };

  test("radar answers follow from distance <= D", () => {
    for (const c of GOLDEN_CASES.filter((x) => family(x) === "radar")) {
      if (c.expected.status !== "answer") continue;
      const i = c.input;
      if (!("anchor" in i) || i.hider === null) throw new Error(c.id);
      const d = cm(i.anchor.at, i.hider.at);
      const D = radarCm(c);
      expect(c.expected.answer, `${c.id}: d=${d} cm, D=${D} cm`).toBe(
        d <= D ? "yes" : "no",
      );
      const margin = Math.abs(d / 100 - D / 100);
      expect(c.expected.borderline, c.id).toBe(margin < i.hider.accuracyM);
    }
  });

  test("thermometer answers follow from dE < dS", () => {
    for (const c of GOLDEN_CASES.filter((x) => family(x) === "thermometer")) {
      if (c.expected.status !== "answer") continue;
      const i = c.input;
      if (!("start" in i) || i.hider === null) throw new Error(c.id);
      const dS = cm(i.start.at, i.hider.at);
      const dE = cm(i.end.at, i.hider.at);
      expect(c.expected.answer, `${c.id}: dS=${dS} dE=${dE}`).toBe(
        dE < dS ? "hotter" : "colder",
      );
      // Mirror constructions must be exact ties.
      if (c.tags.includes("tie")) expect(dE, c.id).toBe(dS);
    }
  });
});

describe.skipIf(computeAnswer === undefined)(
  "computeAnswer against the golden cases",
  () => {
    // TODO(GEO-03): remove skipIf once `computeAnswer` exists.
    for (const c of GOLDEN_CASES) {
      test(`${c.id}: ${c.why}`, async () => {
        const map = await buildGoldenMap();
        const got: AnswerResult = computeAnswer!(map, c.input);
        if (c.expected.status === "location_unavailable") {
          expect(got).toEqual({ status: "location_unavailable" });
          return;
        }
        expect(got.status).toBe("answer");
        if (got.status !== "answer") return;
        expect(got.answer).toEqual(c.expected.answer);
        if (c.expected.borderline !== undefined) {
          expect(got.borderline ?? false).toBe(c.expected.borderline);
        }
      });
    }
  },
);
