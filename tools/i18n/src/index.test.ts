import { assertEquals } from "@std/assert";
import * as mod from "./index.ts";

Deno.test("@jetlag/i18n-tools exports the compiler", () => {
  assertEquals(Object.keys(mod).sort(), ["CatalogError", "compileCatalog"]);
});
