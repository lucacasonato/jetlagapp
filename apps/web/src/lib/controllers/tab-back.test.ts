import { expect, test } from "vitest";
import { tabBack } from "./tab-back.ts";

test("back from another tab goes to the first, and from the first it is not taken", () => {
  let selected: string | undefined = "feed";
  const opened: string[] = [];
  const back = tabBack(() => selected, () => "map", () => opened.push("map"));
  expect(back.wants()).toBe(true);
  expect(back.back()).toBe("handled");
  expect(opened).toEqual(["map"]);

  selected = "map";
  expect(back.wants()).toBe(false);
  expect(back.back()).toBe("default");
  expect(opened).toEqual(["map"]);
});

test("a screen that belongs to no tab is not taken", () => {
  const back = tabBack(() => undefined, () => "games", () => {
    throw new Error("must not open");
  });
  expect(back.wants()).toBe(false);
  expect(back.back()).toBe("default");
});
