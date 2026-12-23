import { QUESTIONS } from "@jetlag/rules";
import { describe, expect, test } from "vitest";
import { CATEGORY_KEYS } from "./keys.ts";

describe("question catalog layers", () => {
  test("every required layer is a map category key or the pattern table", () => {
    const known = new Set<string>([...CATEGORY_KEYS, "patterns"]);
    const unknown = QUESTIONS.flatMap((q) =>
      q.requiredLayers.filter((id) => !known.has(id)).map((id) =>
        `${q.id}: ${id}`
      )
    );
    expect(unknown).toEqual([]);
  });
});
