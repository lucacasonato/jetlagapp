import { expect, test } from "vitest";
import catalog from "../messages/en/fixture-nav.json" with { type: "json" };
import type { FixtureRef } from "./messages.ts";
import {
  navBackResult,
  navDepth,
  navDirty,
  navMessages,
  navReselected,
  navRow,
  navSelected,
  navVetoes,
} from "./messages-nav.ts";

function collect(value: unknown): FixtureRef[] {
  if (typeof value !== "object" || value === null) return [];
  if ("key" in value) return [value as FixtureRef];
  return Object.values(value).flatMap(collect);
}

const refs = [
  ...collect(navMessages),
  navRow(1),
  navDepth(1),
  navSelected("a"),
  navReselected("a"),
  navBackResult("handled"),
  navDirty("on"),
  navVetoes(1),
];

test("every navigation reference names a message in the catalog", () => {
  const keys = new Set(Object.keys(catalog));
  for (const ref of refs) expect(keys.has(ref.key)).toBe(true);
});

test("every message in the navigation catalog has a reference", () => {
  const used = new Set(refs.map((ref) => ref.key));
  expect(Object.keys(catalog).filter((key) => !used.has(key))).toEqual([]);
});
