// A snapshot of every implemented golden answer with its integer distances,
// as plain JSON. The Vitest suite and the Deno test both compute it and compare
// it with `answers.json`, so an answer or distance that depends on the runtime
// fails in one of them. Only ids and integers go in (cm, dm), not positions.
// Regenerate with `UPDATE_GOLDEN=1 pnpm exec vitest run packages/geo`.

import { computeAnswer } from "../answer/index.ts";
import { GOLDEN_CASES } from "../../test/golden/expectations.ts";
import { isImplemented, toEngineInput } from "../../test/golden/adapter.ts";
import { buildGoldenMap } from "../../test/golden/map.ts";

export async function computeGoldenAnswers(): Promise<
  Record<string, unknown>
> {
  const map = await buildGoldenMap();
  const out: Record<string, unknown> = {};
  for (const c of GOLDEN_CASES) {
    if (!isImplemented(c.input.question)) continue;
    const result = computeAnswer(map, toEngineInput(c.input));
    out[c.id] = JSON.parse(JSON.stringify(
      result,
      (key, value) =>
        key === "at" || key === "basis"
          ? undefined
          : key === "marginCm" && typeof value === "number"
          ? Math.round(value)
          : value,
    ));
  }
  return out;
}
