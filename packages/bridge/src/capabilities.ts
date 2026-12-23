import type { JetlagBridge } from "./bridge.ts";
import { BridgeError } from "./errors.ts";
import { ALL_CAPABILITIES } from "./protocol.ts";
import type { Capability } from "./protocol.ts";

export { ALL_CAPABILITIES };
export type { Capability };

/** True if the bridge reports the capability. Unknown ids are simply false. */
export function hasCapability(
  bridge: Pick<JetlagBridge, "capabilities">,
  capability: Capability,
): boolean {
  return bridge.capabilities.has(capability);
}

/** Throws `BridgeError("unsupported")` unless the capability is present. */
export function requireCapability(
  bridge: Pick<JetlagBridge, "capabilities">,
  capability: Capability,
): void {
  if (!hasCapability(bridge, capability)) {
    throw new BridgeError("unsupported", `missing capability ${capability}`, {
      capability,
    });
  }
}
