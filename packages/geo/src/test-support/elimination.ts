// A snapshot of the elimination fixtures as plain JSON: the remaining
// stations, the reason codes and the sizes of the mask polygons. The Vitest
// suite and the Deno test both compute it and compare it with
// `elimination.json`, so a result that depends on the runtime fails in one of
// them. Regenerate with `UPDATE_GOLDEN=1 pnpm exec vitest run packages/geo`.

import { EliminationEngine } from "../elimination/engine.ts";
import { CASES, fixtureMaps, STRICT_CASES } from "../elimination/fixtures.ts";
import { areaM2, type MultiPoly } from "../elimination/geom.ts";
import type { EliminationInput } from "../elimination/types.ts";

const MASK_CASES = [
  "radar-yes-5km",
  "thermometer-hotter",
  "coastline-closer",
  "admin1-yes",
  "clip-excluded-zone",
];

function size(p: MultiPoly | null) {
  if (p === null) return null;
  return {
    polygons: p.length,
    rings: p.reduce((n, poly) => n + poly.length, 0),
    vertices: p.reduce(
      (n, poly) => n + poly.reduce((k, r) => k + r.length, 0),
      0,
    ),
    areaM2: Math.round(areaM2(p)),
  };
}

export async function computeEliminationSnapshot(): Promise<
  Record<string, unknown>
> {
  const maps = await fixtureMaps();
  const engines = new Map<string, EliminationEngine>();
  const engineOf = (key: keyof typeof maps) => {
    let e = engines.get(key);
    if (e === undefined) {
      e = new EliminationEngine(maps[key]);
      engines.set(key, e);
    }
    return e;
  };
  const out: Record<string, unknown> = {};
  const record = (
    id: string,
    engine: EliminationEngine,
    input: EliminationInput,
    mask: boolean,
  ) => {
    const result = engine.eliminate(input);
    const entry: Record<string, unknown> = {
      remaining: result.remaining,
      eliminated: result.eliminated.map((e) =>
        `${e.station} ${e.reason.constraintId} ${e.reason.code}`
      ),
      skipped: result.skipped,
      strictApplied: result.strictApplied,
    };
    if (mask) {
      const m = engine.mask(input, result);
      entry["mask"] = size(m.mask);
      entry["candidates"] = size(m.candidates);
      entry["strict"] = size(m.strict);
    }
    out[id] = entry;
  };
  for (const c of CASES) {
    record(c.id, engineOf(c.map), c.input, MASK_CASES.includes(c.id));
  }
  for (const c of STRICT_CASES) {
    record(c.id, engineOf("golden"), c.input, c.id === "strict-on-2300");
  }
  return out;
}
