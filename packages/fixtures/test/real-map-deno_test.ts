// Deno side of the Monaco fixture map test: the same loader and the same
// answers as `real-map.test.ts` (Vitest). Not named `*.test.ts` so Vitest
// skips it. `Deno` is read from the global scope so the package's `tsc`
// check (no Deno types) still passes.
import { assertEquals } from "@std/assert";
import { REAL_MAP_PINS } from "../src/real-map.ts";
import { loadRealMapFromDisk } from "../node/real-map.ts";
import { CASES, run } from "./real-map-cases.ts";

const { Deno } = globalThis as unknown as {
  Deno: { test(name: string, fn: () => Promise<void>): void };
};

Deno.test("the Monaco fixture map loads under Deno", async () => {
  const map = await loadRealMapFromDisk();
  assertEquals(map.manifestSha256, REAL_MAP_PINS.monaco);
  assertEquals(map.index.stations.count, 83);
});

Deno.test("real answers on the Monaco map match under Deno", async () => {
  const map = await loadRealMapFromDisk();
  for (const c of CASES) {
    const result = run(map, c);
    if (result.status !== "answer") throw new Error(`${c.id}: unavailable`);
    assertEquals(result.answer, c.answer, c.id);
  }
});
