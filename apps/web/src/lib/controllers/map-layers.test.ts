import { expect, test } from "vitest";
import { MapLayerChoices, mapLayersOf, seekersViewOn } from "./map-layers.ts";

test("keeps the player's choices as changes and says when they change", () => {
  const choices = new MapLayerChoices();
  let calls = 0;
  const off = choices.onChange(() => calls++);
  choices.set(["eliminated"], false);
  choices.set(["candidates", "eliminated"], true);
  expect([...choices.changed]).toEqual([
    ["eliminated", true],
    ["candidates", true],
  ]);
  expect(calls).toBe(2);
  off();
  choices.set(["candidates"], false);
  expect(calls).toBe(2);
});

test("without a map there are no layers", () => {
  const layers = mapLayersOf(undefined, [], new Map([["eliminated", true]]));
  expect(layers.groups).toEqual([]);
  // A choice still counts, so the seekers' view follows it.
  expect(seekersViewOn(layers.visible)).toBe(true);
});

test("the seekers' view is on while either of its layers is", () => {
  expect(seekersViewOn(new Set())).toBe(false);
  expect(seekersViewOn(new Set(["candidates"]))).toBe(true);
  expect(seekersViewOn(new Set(["eliminated"]))).toBe(true);
});
