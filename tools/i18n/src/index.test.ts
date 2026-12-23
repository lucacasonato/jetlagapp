import { assert } from "@std/assert";
import * as mod from "./index.ts";

Deno.test("@jetlag/i18n-tools exports the compiler and the catalog tools", () => {
  for (
    const name of [
      "compileCatalog",
      "lintCatalog",
      "runChecks",
      "pseudoMessage",
      "buildCatalogs",
    ]
  ) {
    assert(name in mod, name);
  }
});
