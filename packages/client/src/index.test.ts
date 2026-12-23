import { expect, test } from "vitest";
import * as mod from "./index.ts";

test("@jetlag/client loads", () => {
  expect(Object.keys(mod)).toEqual([]);
});
