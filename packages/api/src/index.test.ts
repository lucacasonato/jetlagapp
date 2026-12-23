import { expect, test } from "vitest";
import * as mod from "./index.ts";

test("@jetlag/api loads", () => {
  expect(Object.keys(mod)).toEqual([]);
});
