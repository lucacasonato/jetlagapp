import { composeDeck, type MapDeckInput, QUESTIONS } from "@jetlag/rules";
import { describe, expect, test } from "vitest";
import { buildGoldenMap } from "../../test/golden/map.ts";
import {
  layerStates,
  layersWithFeatures,
  mapDeckInputOf,
  validationReport,
} from "./availability.ts";
import { MapBundle } from "./bundle.ts";
import { checkBundle } from "./check.ts";
import { QuestionAvailability } from "./primitives.ts";

describe("QuestionAvailability", () => {
  test("a reason is required unless the question is available", () => {
    expect(QuestionAvailability.safeParse({ state: "available" }).success)
      .toBe(true);
    expect(QuestionAvailability.safeParse({ state: "disabled" }).success)
      .toBe(false);
    expect(
      QuestionAvailability.safeParse({
        state: "available",
        reason: "category_empty",
      }).success,
    ).toBe(false);
    expect(
      QuestionAvailability.safeParse({
        state: "alwaysNull",
        reason: "category_empty",
        params: { layer: "zoo" },
      }).success,
    ).toBe(true);
  });

  test("a reason must be one of the known codes", () => {
    expect(
      QuestionAvailability.safeParse({ state: "disabled", reason: "because" })
        .success,
    ).toBe(false);
  });
});

describe("validationReport", () => {
  test("counts by severity, and errors block publishing", () => {
    const entry = (
      code: "NO_STATIONS" | "CATEGORY_EMPTY" | "NO_WATER",
      severity: "error" | "warning" | "info",
    ) => ({ code, severity, params: {}, featureRefs: [] });
    const report = validationReport([
      entry("CATEGORY_EMPTY", "warning"),
      entry("NO_WATER", "info"),
    ]);
    expect(report).toMatchObject({
      errors: 0,
      warnings: 1,
      infos: 1,
      blocksPublishing: false,
    });
    expect(
      validationReport([entry("NO_STATIONS", "error")]).blocksPublishing,
    ).toBe(true);
  });
});

describe("severity of a code", () => {
  test("a bundle entry with another severity than the code's is refused", async () => {
    const { bundle } = await buildGoldenMap();
    const bad: MapBundle = {
      ...bundle,
      validation: [{
        code: "NO_STATIONS",
        severity: "info",
        params: {},
        featureRefs: [],
      }],
    };
    expect(checkBundle(bad).map((i) => i.path.join("."))).toContain(
      "validation.0.severity",
    );
  });
});

describe("reading availability back", () => {
  test("layer states say which layers the rules can ask about", async () => {
    const { bundle } = await buildGoldenMap();
    const states = layerStates(bundle.questionAvailability, QUESTIONS);
    // `layerAvailable(layer)` is "not disabled": an empty layer still answers null.
    const available = (layer: string) =>
      states.get(layer)?.state !== "disabled";
    expect(available("aquarium")).toBe(true);
    expect(states.get("aquarium")?.state).toBe("alwaysNull");
    expect(available("museum")).toBe(true);
  });

  test("a question the author disabled does not disable its layer", () => {
    const states = layerStates(
      {
        "matching.museum": {
          state: "disabled",
          reason: "author_disabled",
          authorReason: "No",
        },
        "measuring.museum": { state: "available" },
      },
      QUESTIONS,
    );
    expect(states.get("museum")).toEqual({ state: "available" });
  });

  test("the worst state of a layer's questions wins", () => {
    const states = layerStates(
      {
        "matching.zoo": { state: "alwaysNull", reason: "category_empty" },
        "measuring.zoo": { state: "disabled", reason: "category_disabled" },
      },
      QUESTIONS,
    );
    expect(states.get("zoo")?.state).toBe("disabled");
  });

  test("the deck input of a bundle goes straight into the deck builder", async () => {
    const { bundle } = await buildGoldenMap();
    const input: MapDeckInput = mapDeckInputOf(bundle);
    expect(input.layersWithFeatures).toEqual(layersWithFeatures(bundle));
    const { advisories } = composeDeck(["base"], input);
    // The small map has no aquarium or airport, which only matters if a card needs it.
    expect(Array.isArray(advisories)).toBe(true);
    // Every layer with features is a layer of the catalogs.
    expect(input.layersWithFeatures).not.toContain("world_countries");
  });
});
