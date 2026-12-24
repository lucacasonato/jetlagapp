// Where the map reads a map version's files from (05 §4.6.6): the device's
// pack when it is complete, otherwise the network. The renderer code is the
// same either way; only the base URL differs.
import type { JetlagBridge } from "@jetlag/bridge";

export interface PackSource {
  base: string;
  /** True when `base` serves the files of a complete pack on the device. */
  local: boolean;
}

/**
 * `networkBase` is the base URL of the map version's files in the object
 * store, with a trailing slash. Files are named the same in both places:
 * the last segment of the pack manifest's `path`.
 */
export async function packSource(
  bridge: Pick<JetlagBridge, "capabilities" | "packs">,
  mapVersionId: string,
  networkBase: string,
): Promise<PackSource> {
  if (!bridge.capabilities.has("packs.v1")) {
    return { base: networkBase, local: false };
  }
  try {
    const status = await bridge.packs.status(mapVersionId);
    if (status.state === "complete") {
      return { base: await bridge.packs.baseUrl(mapVersionId), local: true };
    }
  } catch {
    // Not readable: the network is the fallback.
  }
  return { base: networkBase, local: false };
}
