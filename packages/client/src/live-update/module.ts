// `bridge.liveUpdate` for the native bridge (05 §1.7), on top of the plugin.
import type { BridgeModule } from "@jetlag/bridge";
import { BridgeError } from "@jetlag/bridge";
import type { BootOutcome } from "./boot.ts";
import type { LiveUpdatePort } from "./port.ts";

export interface LiveUpdateModuleOptions {
  port: LiveUpdatePort;
  /** The shell's update channel (`shellChannel`), `null` if it has none. */
  channel: string | null;
  /** Settles when the boot self-check has finished. */
  booted: Promise<BootOutcome>;
}

/** Id reported for the bundle built into the binary. */
export const BUILT_IN_BUNDLE_ID = "builtin";

export function createLiveUpdateModule(
  options: LiveUpdateModuleOptions,
): BridgeModule {
  return {
    capabilities: ["liveUpdate.v1"],
    groups: {
      liveUpdate: {
        async current() {
          const { bundleId } = await options.port.getCurrentBundle();
          return {
            bundleId: bundleId ?? BUILT_IN_BUNDLE_ID,
            builtIn: bundleId === null,
            channel: options.channel,
          };
        },
        // `ready()` itself is called once, by the boot self-check. This
        // resolves when that finished with the bundle accepted.
        async ready() {
          const outcome = await options.booted;
          if (outcome.status !== "ready") {
            throw new BridgeError(
              "failed",
              `boot self-check did not pass: ${outcome.status}`,
            );
          }
        },
      },
    },
    events: {},
  };
}
