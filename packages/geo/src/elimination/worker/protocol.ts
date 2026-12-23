// Messages between the app and the elimination worker. Everything is plain
// data that structured clone handles. The requests only carry public inputs:
// the map and the constraint list, never hider data (see `../types.ts`).

import type { LayerFileKey, MapBundle } from "../../format/index.ts";
import type { LayerFeature, StreetWay } from "../../answer/types.ts";
import type {
  EliminationInput,
  EliminationResult,
  MaskResult,
} from "../types.ts";

/** The map as it is sent to the worker. */
export type WorkerMapData = {
  /** A parsed bundle, or the bundle file's bytes (gzip or JSON). */
  readonly bundle: MapBundle | Uint8Array;
  readonly layers: Partial<Record<LayerFileKey, readonly LayerFeature[]>>;
  readonly streets?: readonly StreetWay[];
  /**
   * Describes the DEM. The worker's `createDem` turns it into a reader. The
   * default worker reads the bytes of the map's DEM file (a `Uint8Array`);
   * without a DEM, sea-level constraints need the seekers' elevation in the
   * question.
   */
  readonly dem?: unknown;
};

export type WorkerRequest =
  | { readonly id: number; readonly type: "load"; readonly map: WorkerMapData }
  | {
    readonly id: number;
    readonly type: "eliminate";
    readonly input: EliminationInput;
  }
  | {
    readonly id: number;
    readonly type: "mask";
    readonly input: EliminationInput;
  };

export type WorkerResponse =
  | { readonly id: number; readonly ok: true; readonly type: "loaded" }
  | {
    readonly id: number;
    readonly ok: true;
    readonly type: "eliminate";
    readonly result: EliminationResult;
  }
  | {
    readonly id: number;
    readonly ok: true;
    readonly type: "mask";
    /** The station result of the same input, so the app needs one call. */
    readonly result: EliminationResult;
    readonly mask: MaskResult;
  }
  | {
    readonly id: number;
    readonly ok: false;
    readonly error: { readonly name: string; readonly message: string };
  };
