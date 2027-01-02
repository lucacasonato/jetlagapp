import { expect, test } from "vitest";
import catalog from "../messages/en/fixture-controls.json" with {
  type: "json",
};
import {
  controlMessages,
  rocks,
  rotations,
  searchDistance,
  searchMore,
} from "./controls-messages.ts";

function allKeys(): string[] {
  const plain = Object.values(controlMessages).flatMap((group) =>
    Object.values(group).map((ref) => ref.key)
  );
  return [
    ...plain,
    rotations(2).key,
    rocks(2).key,
    searchDistance(1).key,
    searchMore(1, 2).key,
  ];
}

test("every reference names a message in the controls catalog", () => {
  const keys = new Set(Object.keys(catalog));
  for (const key of allKeys()) expect(keys.has(key), key).toBe(true);
});

test("every message in the controls catalog has a reference", () => {
  const used = new Set(allKeys());
  expect(Object.keys(catalog).filter((key) => !used.has(key))).toEqual([]);
});
