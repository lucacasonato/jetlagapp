// The client's geo host in a real browser (CLI-04): the elimination module
// worker as the web app starts it, and the hider's proposed answers computed
// on the device from the offline pack. The same cases run under Deno in
// `server/src/geo/elimination-worker.test.ts` and
// `server/src/geo/device-parity.test.ts`.
import { commands } from "vitest/browser";
import { EliminationEngine } from "@jetlag/geo";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import {
  hiderQuestions,
  monacoElimination,
  monacoPackSource,
} from "../src/geo/cases.ts";
import {
  createEliminationService,
  spawnEliminationWorker,
} from "../src/geo/elimination.ts";
import { loadMapPack, type MapPack } from "../src/geo/pack.ts";

// The command is defined in `vitest.browser.config.ts`.
const readMonacoFile = (commands as unknown as Record<
  string,
  (name: string) => Promise<string>
>)["readMonacoFile"]!;

const bytesOf = (base64: string): Uint8Array =>
  Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));

let pack: MapPack;
const service = createEliminationService(spawnEliminationWorker);

beforeAll(async () => {
  pack = await loadMapPack(
    await monacoPackSource(async (name) => bytesOf(await readMonacoFile(name))),
  );
});

afterAll(() => service.dispose());

describe("in the browser", () => {
  test("the page has a module worker and Temporal", () => {
    expect(typeof Worker).toBe("function");
    expect(typeof Temporal.Instant.from).toBe("function");
  });

  test("the hider's proposed answers are computed on the device from the pack", () => {
    const geo = pack.geoPort({
      seekers: () => [],
      now: () => Temporal.Instant.from("2026-12-22T18:00:00Z"),
      hiderStation: () => null,
    });
    for (const c of hiderQuestions()) {
      const result = geo.computeAnswer(c.input);
      if (result.status !== "answer") throw new Error(`${c.id}: unavailable`);
      const want = typeof c.answer === "object"
        ? { kind: "place", featureId: (c.answer as { place: string }).place }
        : { kind: c.answer };
      expect(result.answer, c.id).toEqual(want);
    }
  });

  test("the elimination worker answers like the engine on the page", async () => {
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
    expect(result).toEqual(engine.eliminate(input));
    expect(result.remaining.length).toBeGreaterThan(0);
    expect(result.eliminated.length).toBeGreaterThan(0);
    const { mask } = await service.mask(input);
    expect(mask.candidates.length).toBeGreaterThan(0);
  });

  test("the worker refuses a request with hider data", async () => {
    await service.load(pack);
    await expect(
      service.eliminate({ ...monacoElimination(), hiderStation: "x" } as never),
    ).rejects.toThrow(/hider data/);
  });
});
