export { EliminationEngine, type EliminationMap } from "./engine.ts";
export type {
  AskedQuestion,
  Constraint,
  ConstraintSpec,
  EliminatedStation,
  EliminationInput,
  EliminationReason,
  EliminationResult,
  MaskResult,
  MultiPolygon,
  PolygonRings,
  SkipReason,
} from "./types.ts";
export {
  createEliminationHost,
  type EliminationHost,
  type HostOptions,
} from "./worker/host.ts";
export {
  createEliminationClient,
  type EliminationClient,
  type WorkerLike,
} from "./worker/client.ts";
export type {
  WorkerMapData,
  WorkerRequest,
  WorkerResponse,
} from "./worker/protocol.ts";
