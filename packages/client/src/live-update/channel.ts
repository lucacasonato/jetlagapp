// The update channel is a property of the binary, not of the web bundle: a
// bundle that moves from `beta` to `production` has to ask `production`
// afterwards (05 §1.5). The shell's native setting holds it (the plugin's
// `defaultChannel`, from `apps/native/capacitor.config.ts`).
import { BUNDLE_CHANNELS } from "@jetlag/api";
import type { LiveUpdatePort } from "./port.ts";

/**
 * The channel the shell was built for, or `null` if it has none or the
 * setting is not a channel the api knows. Without a channel the shell does
 * not check for updates.
 */
export async function shellChannel(
  port: Pick<LiveUpdatePort, "getChannel">,
): Promise<string | null> {
  try {
    const { channel } = await port.getChannel();
    return channel !== null &&
        (BUNDLE_CHANNELS as readonly string[]).includes(channel)
      ? channel
      : null;
  } catch {
    return null;
  }
}
