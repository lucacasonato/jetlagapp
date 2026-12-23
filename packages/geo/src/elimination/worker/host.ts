// The worker's logic without the worker: a request handler around one
// `EliminationEngine`. `entry.ts` wires it to `postMessage`; tests call it
// directly, in Vitest and Deno.

import type { Dem } from "../../answer/types.ts";
import { readBundle } from "../../reader.ts";
import { EliminationEngine } from "../engine.ts";
import { assertNoHiderData } from "../guard.ts";
import type { WorkerRequest, WorkerResponse } from "./protocol.ts";

export type HostOptions = {
  /** Builds the DEM reader from the `dem` field of the load request. */
  createDem?: (spec: unknown) => Dem;
};

export type EliminationHost = {
  /** Handles requests one at a time, in the order they arrive. */
  handle(request: WorkerRequest): Promise<WorkerResponse>;
};

export function createEliminationHost(
  options: HostOptions = {},
): EliminationHost {
  let engine: EliminationEngine | null = null;
  let queue: Promise<unknown> = Promise.resolve();

  async function run(request: WorkerRequest): Promise<WorkerResponse> {
    try {
      if (request.type === "load") {
        const { map } = request;
        const bundle = map.bundle instanceof Uint8Array
          ? await readBundle(map.bundle)
          : map.bundle;
        const dem = map.dem === undefined || options.createDem === undefined
          ? undefined
          : options.createDem(map.dem);
        engine = new EliminationEngine({
          bundle,
          layers: map.layers,
          ...(map.streets === undefined ? {} : { streets: map.streets }),
          ...(dem === undefined ? {} : { dem }),
        });
        return { id: request.id, ok: true, type: "loaded" };
      }
      if (engine === null) {
        throw new Error("no map loaded: send a load request first");
      }
      assertNoHiderData(request.input);
      if (request.type === "eliminate") {
        const result = engine.eliminate(request.input);
        return { id: request.id, ok: true, type: "eliminate", result };
      }
      const result = engine.eliminate(request.input);
      const mask = engine.mask(request.input, result);
      return { id: request.id, ok: true, type: "mask", result, mask };
    } catch (e) {
      const error = e instanceof Error ? e : new Error(String(e));
      return {
        id: request.id,
        ok: false,
        error: { name: error.name, message: error.message },
      };
    }
  }

  return {
    handle(request) {
      const next = queue.then(() => run(request));
      queue = next.catch(() => undefined);
      return next;
    },
  };
}
