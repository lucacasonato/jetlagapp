// Golden tests for the sample catalog, run under Vitest (Node, with native
// Temporal or, with JETLAG_FORCE_TEMPORAL_POLYFILL=1, the polyfill).
//
// Compiled messages must equal the reference runtime (`messageformat` with the
// same `:jl:*` functions) running in the same engine. That check is exact on
// every engine. `golden.json` holds the reference output on Deno; `Intl` data
// (CLDR/ICU version) differs between engines, so here only messages that don't
// depend on locale data for dates, durations and units are compared with it.

import { expect, test } from "vitest";
import catalog from "../../../tools/i18n/fixtures/sample.en.json" with {
  type: "json",
};
import golden from "../../../tools/i18n/fixtures/golden.json" with {
  type: "json",
};
import * as compiled from "../../../tools/i18n/fixtures/sample.generated.ts";
import { goldenCases } from "../../../tools/i18n/fixtures/cases.ts";
import { formatReference } from "./reference.ts";

type Message = (args: unknown, ctx: unknown) => string;
const messages = compiled as unknown as Record<string, Message>;
const expected: Record<string, string> = golden;
const sources: Record<string, string> = catalog;

const INTL_DATA_FREE = new Set([
  "test.plain",
  "test.escapes",
  "test.answer",
  "test.count",
  "test.count.exact",
  "test.ordinal",
  "test.multi",
  "test.summary",
  "test.markup",
  "test.missing",
  "test.local",
]);

function exportName(key: string): string {
  return key.replace(/[^A-Za-z0-9_$]/g, "_");
}

test("every case has a golden output", () => {
  const cases = goldenCases();
  expect(cases.length).toBeGreaterThan(500);
  expect(cases.map((c) => c.id).sort()).toEqual(Object.keys(expected).sort());
});

test("compiled messages equal the reference runtime", () => {
  for (const { id, key, args, ctx } of goldenCases()) {
    expect(
      messages[exportName(key)]!(args, ctx),
      id,
    ).toBe(formatReference(sources[key]!, args, ctx));
  }
});

test("compiled messages equal the Deno golden output where Intl data can't differ", () => {
  let compared = 0;
  for (const { id, key, args, ctx } of goldenCases()) {
    if (!INTL_DATA_FREE.has(key)) continue;
    expect(messages[exportName(key)]!(args, ctx), id).toBe(expected[id]);
    compared++;
  }
  expect(compared).toBeGreaterThan(200);
});
