// Golden tests on Deno (05 §11.6): the compiled sample catalog must give the
// reference runtime's output for every case, with native Temporal and with
// the polyfill. `golden.json` pins that output; the browser suite
// (packages/i18n/src/golden.test.ts) checks the same file.

import { assert, assertEquals } from "@std/assert";
import { loadTemporal } from "@jetlag/time";
import * as compiled from "../fixtures/sample.generated.ts";
import { goldenCases } from "../fixtures/cases.ts";
import {
  compileSample,
  FIXTURES,
  goldenText,
  readCatalog,
  referenceOutputs,
} from "./fixtures.ts";

const golden: Record<string, string> = JSON.parse(
  await Deno.readTextFile(new URL("golden.json", FIXTURES)),
);

function exportName(key: string): string {
  return key.replace(/[^A-Za-z0-9_$]/g, "_");
}

type Message = (args: unknown, ctx: unknown) => string;

function compiledOutputs(): Record<string, string> {
  const outputs: Record<string, string> = {};
  const messages = compiled as unknown as Record<string, Message>;
  for (const { id, key, args, ctx } of goldenCases()) {
    outputs[id] = messages[exportName(key)]!(args, ctx);
  }
  return outputs;
}

/** Runs `fn` with the Temporal polyfill installed, then restores the global. */
async function withPolyfill(fn: () => void): Promise<void> {
  const original = (globalThis as { Temporal?: unknown }).Temporal;
  try {
    assertEquals(await loadTemporal({ force: true }), "polyfill");
    fn();
  } finally {
    Object.defineProperty(globalThis, "Temporal", {
      value: original,
      writable: true,
      configurable: true,
      enumerable: false,
    });
  }
}

function assertSame(
  actual: Record<string, string>,
  expected: Record<string, string>,
): void {
  assertEquals(Object.keys(actual).length, Object.keys(expected).length);
  for (const [id, text] of Object.entries(expected)) {
    assertEquals(actual[id], text, id);
  }
}

Deno.test("sample.generated.ts is up to date", async () => {
  const committed = await Deno.readTextFile(
    new URL("sample.generated.ts", FIXTURES),
  );
  assertEquals(
    committed,
    compileSample(await readCatalog()),
    "run `deno task --cwd tools/i18n fixtures`",
  );
});

Deno.test("golden.json is the reference runtime's output", async () => {
  assertEquals(
    goldenText(referenceOutputs(await readCatalog())),
    goldenText(golden),
    "run `deno task --cwd tools/i18n fixtures`",
  );
});

Deno.test("compiled messages match the golden output (native Temporal)", () => {
  assert(typeof Temporal.Instant === "function");
  assertSame(compiledOutputs(), golden);
});

Deno.test("compiled messages match the golden output (polyfill)", async () => {
  await withPolyfill(() => assertSame(compiledOutputs(), golden));
});

Deno.test("the reference runtime gives the golden output (polyfill)", async () => {
  const catalog = await readCatalog();
  await withPolyfill(() => assertSame(referenceOutputs(catalog), golden));
});
