import { expect, test } from "vitest";
import catalog from "../messages/en/fixture-questions.json" with {
  type: "json",
};
import type { FixtureRef } from "./messages.ts";
import { questionMessages } from "./messages-questions.ts";

function collect(value: unknown): FixtureRef[] {
  if (Array.isArray(value)) return value.flatMap(collect);
  if (typeof value === "object" && value !== null) {
    return "key" in value
      ? [value as FixtureRef]
      : Object.values(value).flatMap(collect);
  }
  return [];
}

const refs = collect(questionMessages);

test("every question reference names a message in the catalog", () => {
  const keys = new Set(Object.keys(catalog));
  for (const ref of refs) expect(keys.has(ref.key)).toBe(true);
});

test("every message in the question catalog has a reference", () => {
  const used = new Set(refs.map((ref) => ref.key));
  expect(Object.keys(catalog).filter((key) => !used.has(key))).toEqual([]);
});
