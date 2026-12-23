import { expect, test } from "vitest";
import * as mod from "./index.ts";

test("@jetlag/api exports the contract and its machinery", () => {
  expect(mod.contract).toBeDefined();
  expect(typeof mod.route).toBe("function");
  expect(typeof mod.defineContract).toBe("function");
  expect(typeof mod.generateOpenApi).toBe("function");
});
