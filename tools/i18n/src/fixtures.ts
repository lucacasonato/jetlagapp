// Builds the committed test fixtures from the sample catalog:
// `sample.generated.ts` (compiled) and `golden.json` (reference outputs).
// Run `deno task --cwd tools/i18n fixtures` after changing the compiler, the
// `:jl:*` functions, the sample catalog or the cases.

import { formatReference } from "@jetlag/i18n/reference";
import { compileCatalog } from "./compile.ts";
import { goldenCases } from "../fixtures/cases.ts";

export const FIXTURES = new URL("../fixtures/", import.meta.url);
export const RUNTIME_FROM_FIXTURES = "../../../packages/i18n/src/index.ts";

export async function readCatalog(): Promise<Record<string, string>> {
  return JSON.parse(
    await Deno.readTextFile(new URL("sample.en.json", FIXTURES)),
  );
}

export function compileSample(catalog: Record<string, string>): string {
  return compileCatalog(catalog, {
    runtimeModule: RUNTIME_FROM_FIXTURES,
    sourceName: "sample.en.json",
  });
}

/** Output of the reference runtime for every case, keyed by case id. */
export function referenceOutputs(
  catalog: Record<string, string>,
): Record<string, string> {
  const outputs: Record<string, string> = {};
  for (const { id, key, args, ctx } of goldenCases()) {
    outputs[id] = formatReference(catalog[key]!, args, ctx);
  }
  return outputs;
}

export function goldenText(outputs: Record<string, string>): string {
  return JSON.stringify(outputs, null, 2) + "\n";
}

if (import.meta.main) {
  const catalog = await readCatalog();
  await Deno.writeTextFile(
    new URL("sample.generated.ts", FIXTURES),
    compileSample(catalog),
  );
  await Deno.writeTextFile(
    new URL("golden.json", FIXTURES),
    goldenText(referenceOutputs(catalog)),
  );
}
