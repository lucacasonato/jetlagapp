import { expect, test } from "vitest";
import * as mod from "./index.ts";

test("@jetlag/client exports the live-update boot", () => {
  expect(typeof mod.runBootSelfCheck).toBe("function");
  expect(typeof mod.checkForUpdate).toBe("function");
  expect(typeof mod.startNative).toBe("function");
});
