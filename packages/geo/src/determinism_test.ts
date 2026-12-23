// Deno side of the determinism check: the same golden snapshot as
// `golden.test.ts` (Vitest). Not named `*.test.ts` so Vitest skips it.
// `Deno` is read from the global scope so the package's `tsc` check (no Deno
// types) still passes.
import { readFileSync } from "node:fs";
import { assertEquals } from "@std/assert";
import { computeGoldenAnswers } from "./test-support/answers.ts";
import {
  computeFilesSnapshot,
  fixture,
  fixtureText,
} from "./test-support/files.ts";
import { createDem } from "./files/dem.ts";
import { computeEliminationSnapshot } from "./test-support/elimination.ts";
import {
  createEliminationClient,
  type WorkerLike,
} from "./elimination/worker/client.ts";
import { CASES } from "./elimination/fixtures.ts";
import { buildGoldenMap } from "../test/golden/map.ts";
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

Deno.test("geo elimination matches the snapshot under Deno", async () => {
  const actual = JSON.parse(JSON.stringify(await computeEliminationSnapshot()));
  const expected = JSON.parse(
    readFileSync(
      new URL("./test-support/elimination.json", import.meta.url),
      "utf8",
    ),
  );
  assertEquals(actual, expected);
});

Deno.test("geo file readers match the snapshot under Deno", async () => {
  const actual = JSON.parse(JSON.stringify(await computeFilesSnapshot()));
  const expected = JSON.parse(
    readFileSync(new URL("./test-support/files.json", import.meta.url), "utf8"),
  );
  assertEquals(actual, expected);
});

Deno.test("the DEM sampler gives the pipeline's reference values under Deno", async () => {
  const dem = createDem(
    fixture(
      "physical/d88d6ea70a33620faf4e14feb98420d777aa2c8fee97d561635c1ecae8faba89.pmtiles",
    ),
  );
  await Promise.resolve();
  const reference = JSON.parse(
    fixtureText("expected/dem-reference.json"),
  ) as [number, number, number][];
  for (const [lon, lat, metres] of reference) {
    assertEquals(dem.elevationM(lon, lat), metres);
  }
});

Deno.test("the elimination worker answers over postMessage under Deno", async () => {
  const worker = new Worker(
    new URL("./elimination/worker/entry.ts", import.meta.url),
    { type: "module" },
  );
  const client = createEliminationClient(worker as unknown as WorkerLike);
  try {
    const map = await buildGoldenMap();
    await client.load({ bundle: map.bundle, layers: map.layers });
    for (const id of ["radar-yes-5km", "admin1-yes", "thermometer-hotter"]) {
      const c = CASES.find((x) => x.id === id)!;
      const result = await client.eliminate(c.input);
      assertEquals(result.remaining, c.remaining);
    }
  } finally {
    client.terminate();
  }
});
