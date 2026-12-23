import { expect, test } from "vitest";
import catalog from "../messages/en/fixture-display.json" with { type: "json" };
import { displayMessages } from "./messages-display.ts";

const refs = Object.values(displayMessages).flatMap((group) =>
  Object.values(group)
);

test("every display reference names a message in the catalog", () => {
  const keys = new Set(Object.keys(catalog));
  for (const ref of refs) expect(keys.has(ref.key)).toBe(true);
});

test("every message in the display catalog has a reference", () => {
  const used = new Set(refs.map((ref) => ref.key));
  expect(Object.keys(catalog).filter((key) => !used.has(key))).toEqual([]);
});
