// `bridge.courier` for the native bridge (05 §4.6.4): the TypeScript half of
// the shells' deadline courier. The shell delivers handed-over requests with a
// background URLSession / WorkManager and remembers the outcome; this
// validates what comes back.
import { z } from "zod";
import type { BridgeModule } from "../assemble.ts";
import type { Capability } from "../protocol.ts";
import { CourierDelivered, CourierFailed, CourierStatus } from "../schemas.ts";
import type { CourierRequest } from "../schemas.ts";
import { call, callVoid, listen } from "./plugin.ts";
import type { NativeListenable } from "./plugin.ts";

/** What the shell's plugin offers for the courier. */
export interface NativeCourierPlugin extends NativeListenable {
  courierEnqueue?(options: { request: CourierRequest }): Promise<void>;
  courierStatus?(options: { ids: string[] }): Promise<unknown>;
}

const Statuses = z.object({ statuses: z.array(CourierStatus) });

export function createNativeCourierModule(
  plugin: NativeCourierPlugin,
  advertised: ReadonlySet<string>,
): BridgeModule {
  const group: NonNullable<BridgeModule["groups"]["courier"]> = {};
  const events: BridgeModule["events"] = {};
  const capabilities: Capability[] = [];
  if (
    advertised.has("courier.v1") &&
    typeof plugin.courierEnqueue === "function" &&
    typeof plugin.courierStatus === "function" &&
    typeof plugin.addListener === "function"
  ) {
    group.enqueue = (request) =>
      callVoid(() => plugin.courierEnqueue!({ request }));
    group.status = async (ids) =>
      (await call(() => plugin.courierStatus!({ ids }), Statuses)).statuses;
    events["courier.delivered"] = (cb) =>
      listen(plugin, "courierDelivered", CourierDelivered, cb);
    events["courier.failed"] = (cb) =>
      listen(plugin, "courierFailed", CourierFailed, cb);
    capabilities.push("courier.v1");
  }
  return { capabilities, groups: { courier: group }, events };
}
