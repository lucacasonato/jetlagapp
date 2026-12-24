// Hosts the seekers' elimination worker (02 §4.7, GEO-06).
//
// The engine runs in a module Web Worker so the map stays smooth. The worker
// gets the public map data and public constraints only. This side never sends
// it a hider fix, the hider's station or a hider answer's inputs: the input
// type has no place for them and the worker refuses a request that carries
// any (`assertNoHiderData`). The hider's own answers are computed on the main
// thread by the pack's `geoPort`, never in this worker.
import {
  createEliminationClient,
  type EliminationClient,
  type EliminationInput,
  type EliminationResult,
  type MaskResult,
  type WorkerLike,
} from "@jetlag/geo";
import type { MapPack } from "./pack.ts";

/** Starts the elimination engine's module worker. */
export function spawnEliminationWorker(): WorkerLike {
  // Bundlers need the literal `new Worker(new URL(...))` form to find the entry.
  const worker = new Worker(
    new URL("../../../geo/src/elimination/worker/entry.ts", import.meta.url),
    { type: "module" },
  );
  // A `Worker` has the shape `WorkerLike` needs; its event type is wider.
  return worker as unknown as WorkerLike;
}

export interface EliminationService {
  /** Loads a map version into the worker. Loading the loaded version again does nothing. */
  load(pack: MapPack): Promise<void>;
  eliminate(input: EliminationInput): Promise<EliminationResult>;
  mask(
    input: EliminationInput,
  ): Promise<{ result: EliminationResult; mask: MaskResult }>;
  /** Stops the worker. A later `load` starts a new one. */
  dispose(): void;
}

/**
 * The elimination worker on a worker the caller provides (`spawnEliminationWorker`
 * in the app, a loopback in tests). The worker starts on the first `load`.
 */
export function createEliminationService(
  spawn: () => WorkerLike = spawnEliminationWorker,
): EliminationService {
  let client: EliminationClient | undefined;
  let loaded: string | undefined;
  let loading: Promise<void> = Promise.resolve();

  const ready = (): EliminationClient => {
    if (client === undefined || loaded === undefined) {
      throw new Error("no map loaded: call load first");
    }
    return client;
  };

  return {
    load(pack) {
      // Loads run one after another, so the version is set once it is in.
      const next = loading.then(async () => {
        if (loaded === pack.mapVersionId) return;
        client ??= createEliminationClient(spawn());
        loaded = undefined;
        await client.load(pack.workerMap);
        loaded = pack.mapVersionId;
      });
      loading = next.catch(() => undefined);
      return next;
    },
    async eliminate(input) {
      await loading;
      return ready().eliminate(input);
    },
    async mask(input) {
      await loading;
      return ready().mask(input);
    },
    dispose() {
      client?.terminate();
      client = undefined;
      loaded = undefined;
    },
  };
}
