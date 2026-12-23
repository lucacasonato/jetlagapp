import { ALL_CARDS } from "./all-cards.ts";
import { describe, expect, test } from "vitest";
import { QUESTION_CATEGORY_COUNT } from "../constants.ts";
import { lengthIn, SIZES } from "../units.ts";
import {
  CATEGORIES,
  getCategory,
  getQuestion,
  MAP_LAYER_IDS,
  type QuestionCategory,
  questionDeadline,
  QUESTIONS,
  questionsForSize,
  rewardSteps,
} from "./questions.ts";

const countBy = (cat: QuestionCategory, size: "S" | "M" | "L") =>
  questionsForSize(size).filter((q) => q.category === cat).length;

describe("question counts (01 §4.2, rulebook 03_seeking)", () => {
  test("80 questions in total", () => {
    expect(QUESTIONS).toHaveLength(80);
  });

  test("58 / 71 / 80 per size", () => {
    expect(SIZES.map((s) => questionsForSize(s).length)).toEqual([58, 71, 80]);
  });

  test("per category and size", () => {
    const table = Object.fromEntries(
      CATEGORIES.map((c) => [c.id, SIZES.map((s) => countBy(c.id, s))]),
    );
    expect(table).toEqual({
      matching: [20, 20, 20],
      measuring: [20, 20, 20],
      radar: [10, 10, 10],
      thermometer: [2, 3, 4],
      photo: [6, 14, 18],
      tentacle: [0, 4, 8],
    });
  });

  test("category count per size matches the constants", () => {
    for (const size of SIZES) {
      const present = new Set(questionsForSize(size).map((q) => q.category));
      expect(present.size).toBe(QUESTION_CATEGORY_COUNT[size]);
      expect(CATEGORIES.filter((c) => c.sizes.includes(size))).toHaveLength(
        QUESTION_CATEGORY_COUNT[size],
      );
    }
  });

  test("larger sizes only add questions", () => {
    const ids = (s: "S" | "M" | "L") =>
      new Set(questionsForSize(s).map((q) => q.id));
    for (const id of ids("S")) expect(ids("M").has(id)).toBe(true);
    for (const id of ids("M")) expect(ids("L").has(id)).toBe(true);
  });

  test("ids are unique and start with their category", () => {
    expect(new Set(QUESTIONS.map((q) => q.id)).size).toBe(80);
    for (const q of QUESTIONS) {
      expect(q.id.startsWith(`${q.category}.`)).toBe(true);
    }
  });

  test("a question is never available where its category is not", () => {
    for (const q of QUESTIONS) {
      const cat = getCategory(q.category);
      for (const s of q.sizes) expect(cat.sizes).toContain(s);
    }
  });
});

describe("categories", () => {
  test("rewards (draw/keep) and chalice rewards", () => {
    const rewards = Object.fromEntries(
      CATEGORIES.map((c) => [
        c.id,
        [
          `${c.reward.draw}/${c.reward.keep}`,
          `${c.chaliceReward.draw}/${c.chaliceReward.keep}`,
        ],
      ]),
    );
    expect(rewards).toEqual({
      matching: ["3/1", "4/1"],
      measuring: ["3/1", "4/1"],
      radar: ["2/1", "3/1"],
      thermometer: ["2/1", "3/1"],
      photo: ["1/1", "2/1"],
      tentacle: ["4/2", "5/2"],
    });
  });

  test("chalice adds one drawn card and keeps the same keep", () => {
    for (const c of CATEGORIES) {
      expect(c.chaliceReward.draw).toBe(c.reward.draw + 1);
      expect(c.chaliceReward.keep).toBe(c.reward.keep);
    }
  });

  test("deadlines", () => {
    const deadlines = (cat: QuestionCategory) =>
      SIZES.map((s) => getCategory(cat).deadline[s].toString());
    expect(deadlines("matching")).toEqual(["PT5M", "PT5M", "PT5M"]);
    expect(deadlines("tentacle")).toEqual(["PT5M", "PT5M", "PT5M"]);
    expect(deadlines("photo")).toEqual(["PT10M", "PT10M", "PT20M"]);
  });

  test("question deadline follows its category and size", () => {
    expect(questionDeadline(getQuestion("photo.tree"), "L").toString()).toBe(
      "PT20M",
    );
    expect(questionDeadline(getQuestion("radar.r1"), "L").toString()).toBe(
      "PT5M",
    );
  });

  test("answer kinds", () => {
    expect(getCategory("matching").answerKinds).toEqual(["yes", "no", "null"]);
    expect(getCategory("measuring").answerKinds).toEqual([
      "closer",
      "further",
      "null",
    ]);
    expect(getCategory("radar").answerKinds).toEqual(["yes", "no"]);
    expect(getCategory("thermometer").answerKinds).toEqual([
      "hotter",
      "colder",
    ]);
    expect(getCategory("photo").answerKinds).toEqual([
      "photo",
      "cannot_answer",
    ]);
    expect(getCategory("tentacle").answerKinds).toEqual([
      "place",
      "not_within_reach",
      "null",
    ]);
  });

  test("default die faces are 1 to 6, one per category", () => {
    expect(CATEGORIES.map((c) => c.dieFace)).toEqual([1, 2, 3, 4, 5, 6]);
  });
});

describe("paired values (V2-2, never converted)", () => {
  const pair = (id: string, units: "imperial" | "metric") => {
    const p = getQuestion(id).param;
    if (p === undefined || "kind" in p) throw new Error(`no pair on ${id}`);
    const l = lengthIn(p, units);
    return `${l.value} ${l.unit}`;
  };

  test("radar", () => {
    const printed: [string, string][] = [
      ["0.25 mi", "500 m"],
      ["0.5 mi", "1 km"],
      ["1 mi", "2 km"],
      ["3 mi", "5 km"],
      ["5 mi", "10 km"],
      ["10 mi", "15 km"],
      ["25 mi", "40 km"],
      ["50 mi", "80 km"],
      ["100 mi", "160 km"],
    ];
    printed.forEach(([imperial, metric], i) => {
      expect(pair(`radar.r${i + 1}`, "imperial")).toBe(imperial);
      expect(pair(`radar.r${i + 1}`, "metric")).toBe(metric);
    });
  });

  test("radar choose takes a custom distance", () => {
    const q = getQuestion("radar.choose");
    expect(q.param).toEqual({ kind: "custom" });
    expect(q.seekerInputs).toContainEqual({ kind: "custom_distance" });
  });

  test("thermometer", () => {
    expect(pair("thermometer.t1", "imperial")).toBe("0.5 mi");
    expect(pair("thermometer.t1", "metric")).toBe("1 km");
    expect(pair("thermometer.t2", "metric")).toBe("5 km");
    expect(pair("thermometer.t3", "metric")).toBe("15 km");
    // 50 mi is 75 km here and 80 km in radar. Both are as printed.
    expect(pair("thermometer.t4", "imperial")).toBe("50 mi");
    expect(pair("thermometer.t4", "metric")).toBe("75 km");
    expect(pair("radar.r8", "metric")).toBe("80 km");
  });

  test("thermometer availability per size", () => {
    const ids = (s: "S" | "M" | "L") =>
      questionsForSize(s)
        .filter((q) => q.category === "thermometer")
        .map((q) => q.id);
    expect(ids("S")).toEqual(["thermometer.t1", "thermometer.t2"]);
    expect(ids("M")).toEqual([
      "thermometer.t1",
      "thermometer.t2",
      "thermometer.t3",
    ]);
    expect(ids("L")).toHaveLength(4);
  });

  test("tentacle", () => {
    expect(pair("tentacle.museums", "imperial")).toBe("1 mi");
    expect(pair("tentacle.museums", "metric")).toBe("2 km");
    expect(pair("tentacle.zoos", "imperial")).toBe("15 mi");
    expect(pair("tentacle.zoos", "metric")).toBe("25 km");
  });

  test("tentacle availability", () => {
    const ids = (s: "S" | "M" | "L") =>
      questionsForSize(s)
        .filter((q) => q.category === "tentacle")
        .map((q) => q.id.slice("tentacle.".length));
    expect(ids("S")).toEqual([]);
    expect(ids("M")).toEqual([
      "museums",
      "libraries",
      "movie_theaters",
      "hospitals",
    ]);
    expect(ids("L")).toEqual([
      "museums",
      "libraries",
      "movie_theaters",
      "hospitals",
      "metro_lines",
      "zoos",
      "aquariums",
      "amusement_parks",
    ]);
  });

  test("only radar, thermometer and tentacle carry a distance", () => {
    for (const q of QUESTIONS) {
      const has = q.param !== undefined;
      const expected = ["radar", "thermometer", "tentacle"].includes(
        q.category,
      );
      expect(has, q.id).toBe(expected);
    }
  });
});

describe("answer source, computation and preconditions", () => {
  test("photo is human, everything else is computed", () => {
    for (const q of QUESTIONS) {
      if (q.category === "photo") {
        expect(q.answerSource).toBe("human");
        expect(q.computation).toBeUndefined();
      } else {
        expect(q.answerSource).toBe("computed");
        expect(q.computation).toBeDefined();
      }
    }
  });

  test("computed map questions require layers and the availability check", () => {
    for (const q of QUESTIONS) {
      if (q.requiredLayers.length > 0) {
        expect(q.preconditions, q.id).toContainEqual({
          kind: "map_layers_available",
        });
      }
    }
    expect(getQuestion("matching.museum").requiredLayers).toEqual([
      "museum",
    ]);
    expect(getQuestion("measuring.sea_level").requiredLayers).toEqual([
      "elevation",
    ]);
    expect(getQuestion("radar.r1").requiredLayers).toEqual([]);
    expect(getQuestion("radar.r1").preconditions).toEqual([]);
  });

  test("transit line needs seekers on moving transit and a route pattern", () => {
    const q = getQuestion("matching.transit_line");
    expect(q.preconditions).toContainEqual({
      kind: "seekers_on_moving_transit",
      check: "classifier",
    });
    expect(q.seekerInputs).toContainEqual({ kind: "riding_route_pattern" });
    const others = QUESTIONS.filter((x) => x.id !== q.id).filter((x) =>
      x.preconditions.some((p) => p.kind === "seekers_on_moving_transit")
    );
    expect(others).toEqual([]);
  });

  test("landmass counts an enclosed region as a match", () => {
    expect(getQuestion("matching.landmass").computation).toEqual({
      kind: "matching_containing",
      layer: "landmass",
      enclosedCountsAsMatch: true,
    });
  });

  test("thermometer takes pins", () => {
    for (const q of QUESTIONS.filter((x) => x.category === "thermometer")) {
      expect(q.seekerInputs).toContainEqual({ kind: "thermometer_pins" });
    }
  });

  test("every question captures the ask fix", () => {
    for (const q of QUESTIONS) {
      expect(q.seekerInputs, q.id).toContainEqual({
        kind: "ask_fix",
        required: true,
      });
    }
  });

  test("tentacle question layers match their subject", () => {
    expect(getQuestion("tentacle.metro_lines").computation).toEqual({
      kind: "tentacle",
      layer: "metro_line",
    });
  });
});

describe("repeat-ask cost (01 §4.5)", () => {
  test("first ask is one step of the category reward", () => {
    expect(rewardSteps("matching", 1)).toEqual([{ draw: 3, keep: 1 }]);
  });

  test("a repeat repeats the steps and never combines them", () => {
    expect(rewardSteps("matching", 2)).toEqual([
      { draw: 3, keep: 1 },
      { draw: 3, keep: 1 },
    ]);
    expect(rewardSteps("matching", 3)).toHaveLength(3);
    expect(rewardSteps("matching", 4)).toHaveLength(4);
  });

  test("total drawn and kept scale linearly in every category", () => {
    for (const c of CATEGORIES) {
      for (const n of [1, 2, 3, 5]) {
        const steps = rewardSteps(c.id, n);
        expect(steps).toHaveLength(n);
        expect(steps.reduce((a, s) => a + s.draw, 0)).toBe(c.reward.draw * n);
        expect(steps.reduce((a, s) => a + s.keep, 0)).toBe(c.reward.keep * n);
        for (const s of steps) expect(s).toEqual(c.reward);
      }
    }
  });

  test("tentacle: draw 4 keep 2 each time", () => {
    expect(rewardSteps("tentacle", 2)).toEqual([
      { draw: 4, keep: 2 },
      { draw: 4, keep: 2 },
    ]);
  });

  test("chalice uses the chalice reward on every step", () => {
    expect(rewardSteps("radar", 2, { chalice: true })).toEqual([
      { draw: 3, keep: 1 },
      { draw: 3, keep: 1 },
    ]);
    expect(rewardSteps("tentacle", 1, { chalice: true })).toEqual([
      { draw: 5, keep: 2 },
    ]);
  });

  test("rejects repetitions below 1 or non-integers", () => {
    expect(() => rewardSteps("radar", 0)).toThrow(RangeError);
    expect(() => rewardSteps("radar", -1)).toThrow(RangeError);
    expect(() => rewardSteps("radar", 1.5)).toThrow(RangeError);
  });

  test("returned steps are copies", () => {
    const steps = rewardSteps("radar", 1);
    (steps[0] as { draw: number }).draw = 99;
    expect(getCategory("radar").reward.draw).toBe(2);
  });
});

describe("map layers", () => {
  test("every required layer is a known id", () => {
    for (const q of QUESTIONS) {
      for (const id of q.requiredLayers) {
        expect(MAP_LAYER_IDS, q.id).toContain(id);
      }
    }
  });

  test("every known id is used by some question or card", () => {
    const used = new Set<string>([
      ...QUESTIONS.flatMap((q) => q.requiredLayers),
      ...ALL_CARDS.flatMap((c) => c.mapDependencies ?? []),
      ...ALL_CARDS.flatMap((c) =>
        c.costs.flatMap((x) =>
          x.type === "condition" && x.params?.layer !== undefined
            ? [x.params.layer]
            : []
        )
      ),
    ]);
    expect([...MAP_LAYER_IDS].filter((id) => !used.has(id))).toEqual([]);
  });

  test("transit line reads the stop patterns", () => {
    expect(getQuestion("matching.transit_line").requiredLayers).toEqual([
      "patterns",
    ]);
  });
});

describe("photo measures", () => {
  test("park and the section questions use 5 ft / 2 m", () => {
    for (
      const id of [
        "photo.park",
        "photo.place_of_worship",
        "photo.train_platform",
      ]
    ) {
      expect(getQuestion(id).measures).toEqual([
        { imperial: { unit: "ft", value: 5 }, metric: { unit: "m", value: 2 } },
      ]);
    }
  });

  test("half mile of streets has no printed metric value", () => {
    expect(getQuestion("photo.half_mile_streets").measures).toEqual([
      { imperial: { unit: "mi", value: 0.5 }, metric: null },
    ]);
  });

  test("it is the only measure without a metric value", () => {
    const missing = QUESTIONS.filter((q) =>
      q.measures?.some((x) => x.metric === null)
    ).map((q) => q.id);
    expect(missing).toEqual(["photo.half_mile_streets"]);
  });

  test("only photo questions have measures", () => {
    for (const q of QUESTIONS) {
      if (q.measures !== undefined) expect(q.category).toBe("photo");
    }
  });
});

describe("printed numbers that content uses as arguments", () => {
  test("high-speed rail speeds are paired and not converted", () => {
    const params = getQuestion("measuring.high_speed_line").params;
    expect(params).toEqual({
      newLineSpeed: {
        imperial: { unit: "mph", value: 155 },
        metric: { unit: "km/h", value: 250 },
      },
      upgradedLineSpeed: {
        imperial: { unit: "mph", value: 124 },
        metric: { unit: "km/h", value: 200 },
      },
    });
  });

  test("the coastline channel width is 1 mi / 1.6 km", () => {
    expect(getQuestion("measuring.coastline").params).toEqual({
      channelWidth: {
        imperial: { unit: "mi", value: 1 },
        metric: { unit: "km", value: 1.6 },
      },
    });
  });

  test("the two long-range photos allow 3x zoom", () => {
    for (
      const id of [
        "photo.tallest_mountain_from_station",
        "photo.biggest_water_in_zone",
      ]
    ) {
      expect(getQuestion(id).params).toEqual({ maxZoom: 3 });
    }
  });

  test("no other question has params", () => {
    expect(QUESTIONS.filter((q) => q.params !== undefined).map((q) => q.id))
      .toEqual([
        "measuring.high_speed_line",
        "measuring.coastline",
        "photo.tallest_mountain_from_station",
        "photo.biggest_water_in_zone",
      ]);
  });
});

describe("lookup", () => {
  test("unknown ids throw", () => {
    expect(() => getQuestion("nope.nope")).toThrow(RangeError);
  });
});
