import { expect, test } from "vitest";
import catalog from "../messages/en/fixture-game.json" with { type: "json" };
import {
  durationText,
  gameMessages,
  scrubBack,
  scrubForward,
} from "./messages-game.ts";

const refs = Object.values(gameMessages).flatMap((group) =>
  Object.values(group)
);

test("every game reference names a message in the catalog", () => {
  const keys = new Set(Object.keys(catalog));
  for (const ref of refs) expect(keys.has(ref.key)).toBe(true);
});

test("every message in the game catalog has a reference", () => {
  const used = new Set(refs.map((ref) => ref.key));
  const one = Temporal.Duration.from({ minutes: 1 });
  used.add(durationText(one).key);
  used.add(scrubBack(one).key);
  used.add(scrubForward(one).key);
  expect(Object.keys(catalog).filter((key) => !used.has(key))).toEqual([]);
});
