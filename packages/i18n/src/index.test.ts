import { expect, test } from "vitest";
import * as mod from "./index.ts";

test("@jetlag/i18n exports the runtime and the :jl:* functions", () => {
  expect(Object.keys(FUNCTIONS_OF(mod)).sort()).toEqual([
    "Catalog",
    "FUNCTIONS",
    "MsgError",
    "Out",
    "areaIn",
    "ev",
    "formatDatetime",
    "formatDistance",
    "formatDuration",
    "formatSpeed",
    "implicit",
    "integer",
    "jlDatetime",
    "jlDistance",
    "jlDuration",
    "jlSpeed",
    "localeUnits",
    "measurementLocale",
    "messageFunctionName",
    "number",
    "offset",
    "percent",
    "pick",
    "plain",
    "string",
  ]);
});

test("every registry entry names an exported implementation", () => {
  const exports = mod as unknown as Record<string, unknown>;
  for (const spec of Object.values(mod.FUNCTIONS)) {
    expect(typeof exports[spec.impl]).toBe("function");
  }
});

function FUNCTIONS_OF<T extends object>(m: T): T {
  return m;
}
