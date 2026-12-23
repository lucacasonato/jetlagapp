import { assertEquals } from "@std/assert";
import * as mod from "./index.ts";

Deno.test("@jetlag/codegen loads", () => {
  assertEquals(Object.keys(mod), []);
});
