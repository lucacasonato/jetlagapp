import { assertEquals } from "@std/assert";
import * as mod from "./index.ts";

Deno.test("@jetlag/symbolicate loads", () => {
  assertEquals(Object.keys(mod), []);
});
