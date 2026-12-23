import { assertEquals } from "@std/assert";
import { compareVersions } from "./ios.ts";

Deno.test("compareVersions", () => {
  assertEquals(compareVersions("26.3", "26.10") < 0, true);
  assertEquals(compareVersions("26.3.1", "26.3") > 0, true);
  assertEquals(compareVersions("18.0", "18") === 0, true);
});
