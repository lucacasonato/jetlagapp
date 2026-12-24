import { expect, test } from "vitest";
import catalog from "../messages/en/fixture-flow.json" with { type: "json" };
import { flowMessages, rulesRadius } from "./messages-flow.ts";

const refs = [
  ...Object.values(flowMessages).flatMap((group) => Object.values(group)),
  rulesRadius({
    imperial: { unit: "mi", value: 0.25 },
    metric: { unit: "m", value: 500 },
  }),
];

test("every flow reference names a message in the catalog", () => {
  const keys = new Set(Object.keys(catalog));
  for (const ref of refs) expect(keys.has(ref.key)).toBe(true);
});

test("every message in the flow catalog has a reference", () => {
  const used = new Set(refs.map((ref) => ref.key));
  expect(Object.keys(catalog).filter((key) => !used.has(key))).toEqual([]);
});
