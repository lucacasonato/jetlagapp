import type { BridgeHello, BridgeVersion } from "./schemas.ts";

/**
 * Compiled into the native shell and the web bundle (05 §1.7). Bump `minor`
 * for additive changes (new methods, events, capabilities) and `major` for
 * anything a bundle built against the old version can't survive.
 */
export const BRIDGE_VERSION: BridgeVersion = { major: 1, minor: 0 };

export type BridgeCompatibility =
  /** Same major, and the native side has everything this bundle knows about. */
  | "ok"
  /** Same major, but the shell is older than the bundle. Feature-detect. */
  | "nativeMinorBehind"
  /** Different major. The bundle must not run: show "Update the app". */
  | "majorMismatch";

/** Boot check of the shell's hello against the version this bundle was built with. */
export function checkCompatibility(
  hello: Pick<BridgeHello, "bridgeVersion">,
  expected: BridgeVersion = BRIDGE_VERSION,
): BridgeCompatibility {
  if (hello.bridgeVersion.major !== expected.major) return "majorMismatch";
  if (hello.bridgeVersion.minor < expected.minor) return "nativeMinorBehind";
  return "ok";
}
