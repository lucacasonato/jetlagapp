// `bridge.liveActivity` for the native bridge (05 §8.1). iOS: the run Live
// Activity, which ActivityKit renders on the Lock Screen and in the Dynamic
// Island. The shell ends it by itself at `until`.
import type { BridgeModule } from "../assemble.ts";
import type { Capability } from "../protocol.ts";
import { LiveActivityHandle } from "../schemas.ts";
import type { GameActivityState } from "../schemas.ts";
import { call, callVoid } from "./plugin.ts";

/** What the shell's plugin offers for the run activity. */
export interface NativeLiveActivityPlugin {
  liveActivityStart?(options: { state: GameActivityState }): Promise<unknown>;
  liveActivityUpdate?(
    options: { activityId: string; state: GameActivityState },
  ): Promise<void>;
  liveActivityEnd?(options: { activityId: string }): Promise<void>;
}

export function createNativeLiveActivityModule(
  plugin: NativeLiveActivityPlugin,
  advertised: ReadonlySet<string>,
): BridgeModule {
  const group: NonNullable<BridgeModule["groups"]["liveActivity"]> = {};
  const capabilities: Capability[] = [];
  if (
    advertised.has("liveActivity.v1") &&
    typeof plugin.liveActivityStart === "function" &&
    typeof plugin.liveActivityUpdate === "function" &&
    typeof plugin.liveActivityEnd === "function"
  ) {
    group.start = (state) =>
      call(() => plugin.liveActivityStart!({ state }), LiveActivityHandle);
    group.update = (activityId, state) =>
      callVoid(() => plugin.liveActivityUpdate!({ activityId, state }));
    group.end = (activityId) =>
      callVoid(() => plugin.liveActivityEnd!({ activityId }));
    capabilities.push("liveActivity.v1");
  }
  return { capabilities, groups: { liveActivity: group }, events: {} };
}
