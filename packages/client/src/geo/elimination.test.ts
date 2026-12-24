import { fsReader } from "@jetlag/fixtures/node";
import {
  createDemFromSpec,
  createEliminationHost,
  EliminationEngine,
  type WorkerLike,
  type WorkerRequest,
  type WorkerResponse,
} from "@jetlag/geo";
import { beforeAll, describe, expect, test } from "vitest";
import { monacoElimination, monacoPackSource } from "./cases.ts";
import { createEliminationService } from "./elimination.ts";
import { loadMapPack, type MapPack } from "./pack.ts";

let pack: MapPack;
beforeAll(async () => {
  pack = await loadMapPack(await monacoPackSource(fsReader("monaco")));
});

/** A worker that runs the host on this thread, through structured clone. */
function loopback(requests: string[] = []): WorkerLike {
  const host = createEliminationHost({ createDem: createDemFromSpec });
  const worker: WorkerLike = {
    onmessage: null,
    postMessage(message: WorkerRequest) {
      requests.push(message.type);
      const request = structuredClone(message);
      void host.handle(request).then((response: WorkerResponse) =>
        worker.onmessage?.({ data: structuredClone(response) })
      );
    },
  };
  return worker;
}

describe("the elimination service", () => {
  test("answers like the engine on the same pack", async () => {
    const service = createEliminationService(() => loopback());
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
    // The radar keeps some stations and removes others.
    expect(result.remaining.length).toBeGreaterThan(0);
    expect(result.eliminated.length).toBeGreaterThan(0);
    const { mask } = await service.mask(input);
    expect(mask.candidates.length).toBeGreaterThan(0);
    service.dispose();
  });

  test("loads a version once and waits for the load", async () => {
    const requests: string[] = [];
    const service = createEliminationService(() => loopback(requests));
    // The calls are made before the load has finished.
    const loading = service.load(pack);
    const again = service.load(pack);
    const first = service.eliminate(monacoElimination());
    await Promise.all([loading, again, first]);
    expect(requests).toEqual(["load", "eliminate"]);
    service.dispose();
  });

  test("asks for a map before it eliminates", async () => {
    const service = createEliminationService(() => loopback());
    await expect(service.eliminate(monacoElimination())).rejects.toThrow(
      /no map loaded/,
    );
  });

  test("a new worker starts after dispose", async () => {
    let spawned = 0;
    const service = createEliminationService(() => {
      spawned++;
      return loopback();
    });
    await service.load(pack);
    service.dispose();
    await service.load(pack);
    expect(spawned).toBe(2);
    expect((await service.eliminate(monacoElimination())).total).toBe(83);
    service.dispose();
  });

  test("the worker never takes hider data", async () => {
    const service = createEliminationService(() => loopback());
    await service.load(pack);
    const smuggled = {
      ...monacoElimination(),
      hiderFix: { lat: 43.73, lon: 7.42 },
    };
    await expect(service.eliminate(smuggled)).rejects.toThrow(/hider data/);
    const nested = monacoElimination();
    const bad = {
      ...nested,
      constraints: [{ ...nested.constraints[0]!, hiderStation: "x" }],
    };
    await expect(service.mask(bad)).rejects.toThrow(/hider data/);
    service.dispose();
  });

  test("what is sent to the worker holds the map and the public input, nothing of the hider", async () => {
    const seen: string[] = [];
    const worker = loopback();
    const post = worker.postMessage.bind(worker);
    worker.postMessage = (message) => {
      seen.push(
        JSON.stringify(
          message,
          (_k, v) => v instanceof Uint8Array ? "bytes" : v,
        ),
      );
      post(message);
    };
    const service = createEliminationService(() => worker);
    await service.load(pack);
    await service.eliminate(monacoElimination());
    expect(seen.length).toBe(2);
    for (const message of seen) expect(message).not.toMatch(/hider/i);
    service.dispose();
  });
});
