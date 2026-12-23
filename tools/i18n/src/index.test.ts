import { assertEquals } from "@std/assert";
import * as mod from "./index.ts";

Deno.test("@jetlag/i18n-tools loads", () => {
  assertEquals(Object.keys(mod), []);
});
