// Golden tests on Deno (05 §11.6). The compiled sample catalog must equal the
// reference runtime's output for every case, both computed in this process,
// with native Temporal and with the polyfill. `golden.json` pins the reference
// output on Deno, but ICU/CLDR data varies between Deno builds, so it is only
// compared for messages that don't depend on that data (`INTL_DATA_FREE`).

import { assert, assertEquals } from "@std/assert";
import { loadTemporal } from "@jetlag/time";
import * as compiled from "../fixtures/sample.generated.ts";
import { goldenCases, INTL_DATA_FREE } from "../fixtures/cases.ts";
import {
  compileSample,
  FIXTURES,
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

/** Every case. */
function assertSame(
  actual: Record<string, string>,
  expected: Record<string, string>,
): void {
  assertEquals(Object.keys(actual).length, Object.keys(expected).length);
  for (const [id, text] of Object.entries(expected)) {
    assertEquals(actual[id], text, id);
  }
}

/** Only the messages whose output doesn't depend on ICU data. */
function assertGolden(actual: Record<string, string>): void {
  let compared = 0;
  for (const [id, text] of Object.entries(golden)) {
    if (!INTL_DATA_FREE.has(id.slice(0, id.indexOf("#")))) continue;
    assertEquals(actual[id], text, id);
    compared++;
  }
  assert(compared > 200);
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

Deno.test("golden.json has every case", () => {
  assertEquals(
    goldenCases().map((c) => c.id).sort(),
    Object.keys(golden).sort(),
  );
});

Deno.test("compiled messages equal the reference runtime (native Temporal)", async () => {
  assert(typeof Temporal.Instant === "function");
  assertSame(compiledOutputs(), referenceOutputs(await readCatalog()));
});

Deno.test("compiled messages equal the reference runtime (polyfill)", async () => {
  const catalog = await readCatalog();
  await withPolyfill(() =>
    assertSame(compiledOutputs(), referenceOutputs(catalog))
  );
});

Deno.test("ICU-independent messages match golden.json (native and polyfill)", async () => {
  const catalog = await readCatalog();
  assertGolden(compiledOutputs());
  assertGolden(referenceOutputs(catalog));
  await withPolyfill(() => {
    assertGolden(compiledOutputs());
    assertGolden(referenceOutputs(catalog));
  });
});
