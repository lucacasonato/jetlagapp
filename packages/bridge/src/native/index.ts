// Native bridge (05 §1.7): the TypeScript side of the Swift and Kotlin shells.
// The shell registers one Capacitor plugin, `JetlagBridge`, whose `hello`
// reports the bridge version and the capabilities compiled into the binary.
// Everything a module does not provide is an "unsupported" stub, as on web.
import { assembleBridge } from "../assemble.ts";
import type { BridgeModule } from "../assemble.ts";
import type { JetlagBridge } from "../bridge.ts";
import { BridgeHello } from "../schemas.ts";
import { createNativeMediaModule } from "./media.ts";
import type { NativeMediaPlugin } from "./media.ts";

/** Name the shells register the plugin under (`jsName` / `@CapacitorPlugin`). */
export const NATIVE_PLUGIN_NAME = "JetlagBridge";

/** What the shell's plugin exposes to JavaScript. */
export interface NativeBridgePlugin extends NativeMediaPlugin {
  hello(): Promise<unknown>;
}

export interface NativeBridgeOptions {
  plugin: NativeBridgePlugin;
  /** TypeScript-side implementations, such as the live-update module. */
  modules?: BridgeModule[];
}

/**
 * Asks the shell for its hello, then builds the bridge. Rejects when the
 * shell's answer isn't a valid hello, which the boot self-check treats as a
 * failed boot.
 */
export async function createNativeBridge(
  options: NativeBridgeOptions,
): Promise<JetlagBridge> {
  const hello = BridgeHello.parse(await options.plugin.hello());
  return assembleBridge(hello, [
    createNativeMediaModule(options.plugin, new Set(hello.capabilities)),
    ...(options.modules ?? []),
  ]);
}

export { createNativeMediaModule } from "./media.ts";
export type { NativeMediaPlugin } from "./media.ts";
export type { BridgeModule } from "../assemble.ts";
