// Deno side of the determinism check: the same golden snapshot as
// `golden.test.ts` (Vitest). Not named `*.test.ts` so Vitest skips it.
// `Deno` is read from the global scope so the package's `tsc` check (no Deno
// types) still passes.
import { readFileSync } from "node:fs";
import { assertEquals } from "@std/assert";
import { computeGoldenAnswers } from "./test-support/answers.ts";
import { computeGolden } from "./test-support/golden.ts";
import { smallMap } from "./test-support/synthetic.ts";
import { ALL_CASES } from "../test/conditions/cases.ts";
import { buildConditionsMap } from "../test/conditions/map.ts";

const { Deno } = globalThis as unknown as {
  Deno: { test(name: string, fn: () => Promise<void>): void };
};

Deno.test("geo results match the golden snapshot under Deno", async () => {
  const { bundleBytes, manifest } = await smallMap();
  const actual = JSON.parse(
    JSON.stringify(await computeGolden(bundleBytes, manifest)),
  );
  const expected = JSON.parse(
    readFileSync(
      new URL("./test-support/golden.json", import.meta.url),
      "utf8",
    ),
  );
  assertEquals(actual, expected);
});

Deno.test("geo answers match the golden snapshot under Deno", async () => {
  const actual = JSON.parse(JSON.stringify(await computeGoldenAnswers()));
  const expected = JSON.parse(
    readFileSync(
      new URL("./test-support/answers.json", import.meta.url),
      "utf8",
    ),
  );
  assertEquals(actual, expected);
});

Deno.test("geo condition fixtures give the same results under Deno", async () => {
  const map = await buildConditionsMap();
  for (const c of ALL_CASES) {
    assertEquals(JSON.parse(JSON.stringify(c.run(map))), c.expected, c.id);
  }
});
