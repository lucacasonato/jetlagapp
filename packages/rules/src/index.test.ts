import { expect, test } from "vitest";
import * as mod from "./index.ts";

test("@jetlag/rules loads", () => {
  expect(Object.keys(mod)).toEqual([]);
});
