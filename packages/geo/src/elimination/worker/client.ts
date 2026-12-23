// The app side of the worker protocol: promises over `postMessage`.

import type {
  EliminationInput,
  EliminationResult,
  MaskResult,
} from "../types.ts";
import type {
  WorkerMapData,
  WorkerRequest,
  WorkerResponse,
} from "./protocol.ts";

/** What the client needs of a `Worker` (also satisfied by a test loopback). */
export type WorkerLike = {
  postMessage(message: WorkerRequest): void;
  onmessage: ((event: { data: WorkerResponse }) => void) | null;
  terminate?(): void;
};

export type EliminationClient = {
  load(map: WorkerMapData): Promise<void>;
  eliminate(input: EliminationInput): Promise<EliminationResult>;
  mask(
    input: EliminationInput,
  ): Promise<{ result: EliminationResult; mask: MaskResult }>;
  terminate(): void;
};

export function createEliminationClient(worker: WorkerLike): EliminationClient {
  let nextId = 1;
  const pending = new Map<number, {
    resolve(r: WorkerResponse & { ok: true }): void;
    reject(e: Error): void;
  }>();

  worker.onmessage = (event) => {
    const response = event.data;
    const waiting = pending.get(response.id);
    if (waiting === undefined) return;
    pending.delete(response.id);
    if (response.ok) waiting.resolve(response);
    else {
      const error = new Error(response.error.message);
      error.name = response.error.name;
      waiting.reject(error);
    }
  };

  function send(
    request: WorkerRequest extends infer R
      ? R extends { id: number } ? Omit<R, "id"> : never
      : never,
  ): Promise<WorkerResponse & { ok: true }> {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      worker.postMessage({ ...request, id } as WorkerRequest);
    });
  }

  return {
    async load(map) {
      await send({ type: "load", map });
    },
    async eliminate(input) {
      const r = await send({ type: "eliminate", input });
      if (r.type !== "eliminate") throw new Error("unexpected response");
      return r.result;
    },
    async mask(input) {
      const r = await send({ type: "mask", input });
      if (r.type !== "mask") throw new Error("unexpected response");
      return { result: r.result, mask: r.mask };
    },
    terminate() {
      worker.terminate?.();
      for (const p of pending.values()) p.reject(new Error("terminated"));
      pending.clear();
    },
  };
}
