import { expect, test } from "vitest";
import { iconNames, themeNames, themes } from "./index.ts";

test("@jetlag/tokens exports tokens and icon names", () => {
  expect(themeNames).toEqual(["light", "dark", "sunlight"]);
  expect(themes.light.sys.surface.base).toBe("#F0F0F0");
  expect(iconNames).toContain("category.matching");
});
