import { expect, test } from "vitest";
import * as mod from "./index.ts";

test("@jetlag/i18n loads", () => {
  expect(Object.keys(mod)).toEqual([]);
});
