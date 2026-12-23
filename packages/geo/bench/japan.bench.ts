// Benchmarks on the Japan-scale synthetic map (8,500 stations, 05 §11.7).
// Run with `pnpm --filter @jetlag/geo bench`. Vitest runs benchmark files in a
// separate project (see `benchmark.include` in the root vitest.config.ts), so
// `vitest run` and CI tests are not slowed down. The family benchmarks assert
// the p99 targets in `P99_TARGET_MS`.
import { describe, expect, test } from "vitest";
import { generateSyntheticMap } from "../../../pipelines/maps/synthetic/src/mod.ts";
import { MapBundle } from "../src/format/index.ts";
import type { AnswerInput } from "../test/golden/types.ts";
import { buildQueries, P99_TARGET_MS, type Query } from "./queries.ts";

// TODO(GEO-03): import `computeAnswer` and the real map loader from
// `@jetlag/geo`, then the family benchmarks below run.
const computeAnswer = undefined as
  | ((bundle: unknown, input: AnswerInput) => unknown)
  | undefined;

describe("Japan-scale map", () => {
  test("bundle: parse and validate", async ({ bench }) => {
    const map = await generateSyntheticMap({ preset: "japan", seed: 1 });
    const result = await bench("parse and validate the bundle", () => {
      MapBundle.parse(structuredClone(map.bundle));
    }).run();
    expect(result.latency.mean).toBeGreaterThan(0);
  });

  describe.skipIf(computeAnswer === undefined)("computeAnswer", () => {
    for (
      const family of [
        "radar",
        "thermometer",
        "matching",
        "measuring",
        "tentacle",
      ] as const
    ) {
      test(family, async ({ bench }) => {
        const map = await generateSyntheticMap({ preset: "japan", seed: 1 });
        const set: Query[] = buildQueries(map.bundle, 20).filter((q) =>
          q.family === family
        );
        let i = 0;
        const result = await bench(`${family} round robin`, () => {
          computeAnswer!(map.bundle, set[i++ % set.length]!.input);
        }).run();
        expect(result.latency.p99).toBeLessThanOrEqual(P99_TARGET_MS[family]);
      });
    }
  });
});
