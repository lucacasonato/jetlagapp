// The rules package's `GeoPort` on the geo engine (RULES-06, 05 §2.5).
//
// The port itself is `@jetlag/geo`'s `EngineGeoPort`, the same code the hider's
// device runs offline. This adds what only the server does: every computed
// answer is appended to the replay log with its inputs.
import {
  EngineGeoPort as DeviceGeoPort,
  type GeoMap,
  type GeoPortContext as DeviceContext,
} from "@jetlag/geo";
import type { Logger } from "../log.ts";
import { GEO_ENGINE_VERSION, type ReplayLog } from "./replay.ts";

export { GeoUnavailableError, toAnswerInput, toPortResult } from "@jetlag/geo";

/** What the port needs from the game around it. */
export interface GeoPortContext extends Omit<DeviceContext, "onComputed"> {
  gameId: string;
  replay: ReplayLog;
  logger?: Logger;
}

export class EngineGeoPort extends DeviceGeoPort {
  constructor(map: GeoMap, ctx: GeoPortContext) {
    super(map, {
      seekers: ctx.seekers,
      now: ctx.now,
      hiderStation: ctx.hiderStation,
      onComputed(computed) {
        const replayId = ctx.replay.append({
          gameId: ctx.gameId,
          kind: "answer",
          subject: computed.question,
          at: computed.now,
          mapVersionId: map.mapVersionId,
          geoAlgoVersion: map.geoAlgoVersion,
          engineVersion: GEO_ENGINE_VERSION,
          inputs: computed.inputs,
          outputs: computed.outputs,
        });
        ctx.logger?.debug("geo.computed", {
          gameId: ctx.gameId,
          kind: "answer",
          subject: computed.question,
          mapVersionId: map.mapVersionId,
          replayId,
          status: computed.outputs.status,
        });
      },
    });
  }
}
