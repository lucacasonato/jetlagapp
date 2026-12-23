import { assertEquals } from "@std/assert";
import * as mod from "./index.ts";

Deno.test("@jetlag/simbot loads", () => {
  assertEquals(Object.keys(mod), []);
});
