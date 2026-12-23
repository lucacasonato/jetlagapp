import { expect, test } from "vitest";
import { COMPONENT_STATUSES, isComponentStatus } from "./status.ts";

// `index.ts` re-exports `.svelte` files, which Vitest does not compile. The
// logic that is not a component is tested through its own module.
test("component status values", () => {
  expect(COMPONENT_STATUSES).toEqual(["draft", "beta", "stable"]);
  expect(isComponentStatus("beta")).toBe(true);
  expect(isComponentStatus("released")).toBe(false);
  expect(isComponentStatus(undefined)).toBe(false);
});
