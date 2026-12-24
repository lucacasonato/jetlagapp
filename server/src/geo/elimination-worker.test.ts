// The client's elimination worker host on a real module Worker (CLI-04, 02
// §4.7), under Deno. The browser runs the same entry in
// `packages/client/browser/elimination.browser.test.ts`. The worker answers like
// the engine on the same map, and it refuses a request with hider data.
import { assert, assertEquals, assertRejects } from "@std/assert";
import { EliminationEngine } from "@jetlag/geo";
import { fsReader } from "../../../packages/fixtures/node/real-map.ts";
import {
  monacoElimination,
  monacoPackSource,
} from "../../../packages/client/src/geo/cases.ts";
import {
  createEliminationService,
  spawnEliminationWorker,
} from "../../../packages/client/src/geo/elimination.ts";
import { loadMapPack } from "../../../packages/client/src/geo/pack.ts";

Deno.test("the elimination worker runs as a module worker and answers like the engine", async () => {
  const pack = await loadMapPack(await monacoPackSource(fsReader("monaco")));
  const service = createEliminationService(spawnEliminationWorker);
  try {
    await service.load(pack);
    const input = monacoElimination();
    const map = pack.geoMap.map;
    const engine = new EliminationEngine({
      bundle: map.bundle,
      layers: map.layers,
      ...(map.streets === undefined ? {} : { streets: map.streets }),
      dem: map.dem,
    });
    const result = await service.eliminate(input);
    assertEquals(result, engine.eliminate(input));
    assert(result.remaining.length > 0);
    assert(result.eliminated.length > 0);
    const { mask } = await service.mask(input);
    assert(mask.candidates.length > 0);

    // Hider data is refused inside the worker, not only by the types.
    await assertRejects(
      () => service.eliminate({ ...input, hiderStation: "x" } as never),
      Error,
      "hider data",
    );
  } finally {
    service.dispose();
  }
});
