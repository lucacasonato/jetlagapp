// The Web Worker entry: run this file as a module worker.
//
//   new Worker(new URL("./entry.ts", import.meta.url), { type: "module" })
//
// It only forwards messages to the host. The app talks to it through
// `createEliminationClient`.

import { createDemFromSpec } from "../../files/dem.ts";
import { createEliminationHost } from "./host.ts";
import type { WorkerRequest } from "./protocol.ts";

type WorkerScope = {
  onmessage: ((event: { data: unknown }) => void) | null;
  postMessage(message: unknown): void;
};

const scope = globalThis as unknown as WorkerScope;
// The DEM spec is the bytes of the map's DEM file.
const host = createEliminationHost({ createDem: createDemFromSpec });

scope.onmessage = (event) => {
  void host.handle(event.data as WorkerRequest).then((response) =>
    scope.postMessage(response)
  );
};
