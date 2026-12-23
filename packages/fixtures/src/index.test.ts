import { expect, test } from "vitest";
import * as mod from "./index.ts";

test("@jetlag/fixtures loads", () => {
  expect(Object.keys(mod)).toEqual([]);
});
