import { BASE_CARDS, MAP_LAYER_IDS, QUESTIONS } from "@jetlag/rules";
import { describe, expect, test } from "vitest";
import { CATEGORY_KEYS } from "./keys.ts";

const known = new Set<string>([...CATEGORY_KEYS, "patterns"]);

describe("question catalog layers", () => {
  test("every required layer is a map category key or the pattern table", () => {
    const unknown = QUESTIONS.flatMap((q) =>
      q.requiredLayers.filter((id) => !known.has(id)).map((id) =>
        `${q.id}: ${id}`
      )
    );
    expect(unknown).toEqual([]);
  });
});

describe("card catalog layers", () => {
  test("every card map dependency is a map category key or the pattern table", () => {
    const unknown = BASE_CARDS.flatMap((c) =>
      (c.mapDependencies ?? []).filter((id) => !known.has(id)).map((id) =>
        `${c.id}: ${id}`
      )
    );
    expect(unknown).toEqual([]);
  });

  test("the shared layer id list is a subset of the map keys", () => {
    expect(MAP_LAYER_IDS.filter((id) => !known.has(id))).toEqual([]);
  });
});
