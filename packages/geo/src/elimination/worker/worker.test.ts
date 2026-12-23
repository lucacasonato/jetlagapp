import { beforeAll, expect, test } from "vitest";
import { buildGoldenMap, type GoldenMap } from "../../../test/golden/map.ts";
import { EliminationEngine } from "../engine.ts";
import { CASES, constraint, input, pin } from "../fixtures.ts";
import { createEliminationClient, type WorkerLike } from "./client.ts";
import { createEliminationHost } from "./host.ts";
import type { WorkerRequest, WorkerResponse } from "./protocol.ts";

let golden: GoldenMap;
beforeAll(async () => {
  golden = await buildGoldenMap();
});

const mapData = () => ({
  bundle: golden.bundle,
  layers: golden.layers,
  streets: golden.streets,
  dem: "golden-plane",
});

/** A worker that runs the host on the same thread, through structured clone. */
function loopback(): WorkerLike {
  const host = createEliminationHost({
    createDem: () => ({ elevationM: (lon) => golden.dem.elevationM(lon, 0) }),
  });
  const worker: WorkerLike = {
    onmessage: null,
    postMessage(message: WorkerRequest) {
      const request = structuredClone(message);
      void host.handle(request).then((response: WorkerResponse) =>
        worker.onmessage?.({ data: structuredClone(response) })
      );
    },
  };
  return worker;
}

test("the host answers like the engine", async () => {
  const client = createEliminationClient(loopback());
  await client.load(mapData());
  const engine = new EliminationEngine({
    bundle: golden.bundle,
    layers: golden.layers,
    streets: golden.streets,
    dem: golden.dem,
  });
  for (const c of CASES.filter((x) => x.map === "golden")) {
    expect(await client.eliminate(c.input), c.id).toEqual(
      engine.eliminate(c.input),
    );
  }
});

test("mask returns the station result with the polygons", async () => {
  const client = createEliminationClient(loopback());
  await client.load(mapData());
  const i = input([
    constraint("q1", {
      kind: "question",
      asked: { question: "radar.r4", anchor: pin(0, 300) },
      answer: "yes",
    }),
  ]);
  const { result, mask } = await client.mask(i);
  expect(result.remaining).toEqual(["st-b", "st-c", "st-d"]);
  expect(mask.candidates.length).toBe(3);
});

test("the host reads a bundle sent as bytes", async () => {
  const client = createEliminationClient(loopback());
  const bytes = new TextEncoder().encode(JSON.stringify(golden.bundle));
  await client.load({ ...mapData(), bundle: bytes });
  const result = await client.eliminate(input([]));
  expect(result.total).toBe(14);
});

test("requests before a load, and bad bundles, are errors", async () => {
  const client = createEliminationClient(loopback());
  await expect(client.eliminate(input([]))).rejects.toThrow(/no map loaded/);
  await expect(
    client.load({ ...mapData(), bundle: new TextEncoder().encode("{}") }),
  ).rejects.toThrow();
});

test("requests are handled in order", async () => {
  const host = createEliminationHost();
  const first = host.handle({ id: 1, type: "load", map: mapData() });
  const second = host.handle({ id: 2, type: "eliminate", input: input([]) });
  expect((await first).ok).toBe(true);
  const r = await second;
  expect(r.ok && r.type === "eliminate" && r.result.total).toBe(14);
});

test("the host rejects a request with hider data", async () => {
  const client = createEliminationClient(loopback());
  await client.load(mapData());
  const bad = { ...input([]), hiderStation: "st-a" };
  await expect(client.eliminate(bad)).rejects.toThrow(/hider data/);
});
