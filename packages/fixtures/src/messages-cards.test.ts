import { expect, test } from "vitest";
import { cardDef } from "@jetlag/rules";
import catalog from "../messages/en/fixture-cards.json" with { type: "json" };
import content from "../../../content/en/effects.json" with { type: "json" };
import conditions from "../../../content/en/conditions.json" with {
  type: "json",
};
import {
  cardMessages,
  clearRequirementKey,
  costConditionKey,
} from "./messages-cards.ts";

type Ref = { readonly key: string };
const flatten = (value: unknown): Ref[] => {
  if (typeof value !== "object" || value === null) return [];
  if ("key" in value) return [value as Ref];
  return Object.values(value).flatMap(flatten);
};
const refs = flatten(cardMessages);

test("every card reference names a message in the catalog", () => {
  const keys = new Set(Object.keys(catalog));
  for (const ref of refs) expect(keys.has(ref.key), ref.key).toBe(true);
});

test("every message in the card catalog has a reference", () => {
  const used = new Set(refs.map((ref) => ref.key));
  expect(Object.keys(catalog).filter((key) => !used.has(key))).toEqual([]);
});

test("a curse with a gate names its clear requirement in the content", () => {
  const def = cardDef("curse_luxury_car")!;
  const key = clearRequirementKey(def)!;
  expect(key in content).toBe(true);
  expect(clearRequirementKey(cardDef("veto")!)).toBeNull();
});

test("a curse with a condition cost names its label in the content", () => {
  const key = costConditionKey(cardDef("curse_bridge_troll")!);
  expect(key !== null && key in conditions).toBe(true);
  expect(costConditionKey(cardDef("veto")!)).toBeNull();
});
