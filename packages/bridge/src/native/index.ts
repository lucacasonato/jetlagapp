// Native bridge (05 §1.7): the TypeScript side of the Swift and Kotlin shells.
// The shell registers one Capacitor plugin, `JetlagBridge`, whose `hello`
// reports the bridge version and the capabilities compiled into the binary.
// Everything a module does not provide is an "unsupported" stub, as on web.
import { assembleBridge } from "../assemble.ts";
import type { BridgeModule } from "../assemble.ts";
import type { JetlagBridge } from "../bridge.ts";
import { BridgeHello } from "../schemas.ts";
import { webEnvFromGlobal } from "../web/env.ts";
import type { WebEnv } from "../web/env.ts";
import { createNativeAppStateModule } from "./app-state.ts";
import { createNativeAuthModule } from "./auth.ts";
import type { NativeAuthPlugin } from "./auth.ts";
import { createNativeCourierModule } from "./courier.ts";
import type { NativeCourierPlugin } from "./courier.ts";
import { createNativeDeviceModule } from "./device.ts";
import type { NativeDevicePlugin } from "./device.ts";
import { createNativeDiagnosticsModule } from "./diagnostics.ts";
import type { NativeDiagnosticsPlugin } from "./diagnostics.ts";
import { createNativeLiveActivityModule } from "./live-activity.ts";
import type { NativeLiveActivityPlugin } from "./live-activity.ts";
import { createNativeLocationModule } from "./location.ts";
import type { NativeLocationPlugin } from "./location.ts";
import { createNativeMediaModule } from "./media.ts";
import type { NativeMediaPlugin } from "./media.ts";
import { createNativeNavModule } from "./nav.ts";
import type { NativeNavPlugin } from "./nav.ts";
import { createNativeNavStackModule } from "./navstack.ts";
import type { NativeNavStackPlugin } from "./navstack.ts";
import { createNativePacksModule } from "./packs.ts";
import type { NativePacksPlugin } from "./packs.ts";
import { createNativeSecureStoreModule } from "./secure-store.ts";
import type { NativeSecureStorePlugin } from "./secure-store.ts";
import { createNativeUiModule } from "./ui.ts";
import type { NativeUiPlugin } from "./ui.ts";

/** Name the shells register the plugin under (`jsName` / `@CapacitorPlugin`). */
export const NATIVE_PLUGIN_NAME = "JetlagBridge";

/** What the shell's plugin exposes to JavaScript. */
export interface NativeBridgePlugin
  extends
    NativeLocationPlugin,
    NativeMediaPlugin,
    NativePacksPlugin,
    NativeCourierPlugin,
    NativeNavPlugin,
    NativeNavStackPlugin,
    NativeUiPlugin,
    NativeAuthPlugin,
    NativeDiagnosticsPlugin,
    NativeLiveActivityPlugin,
    NativeSecureStorePlugin,
    NativeDevicePlugin {
  hello(): Promise<unknown>;
}

export interface NativeBridgeOptions {
  plugin: NativeBridgePlugin;
  /** TypeScript-side implementations, such as the live-update module. */
  modules?: BridgeModule[];
  /** The page's browser APIs, for `app.stateChange`. Defaults to the globals. */
  env?: Pick<WebEnv, "document">;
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
  const advertised = new Set(hello.capabilities);
  return assembleBridge(hello, [
    createNativeSecureStoreModule(options.plugin, advertised),
    createNativeLocationModule(options.plugin, advertised),
    createNativeMediaModule(options.plugin, advertised),
    createNativePacksModule(options.plugin, advertised),
    createNativeCourierModule(options.plugin, advertised),
    createNativeNavModule(options.plugin, advertised),
    createNativeNavStackModule(options.plugin, advertised),
    createNativeUiModule(options.plugin, advertised),
    createNativeDiagnosticsModule(options.plugin, advertised),
    createNativeAuthModule(options.plugin, advertised),
    createNativeLiveActivityModule(options.plugin, advertised),
    createNativeDeviceModule(options.plugin, advertised),
    createNativeAppStateModule(options.env ?? webEnvFromGlobal(), advertised),
    ...(options.modules ?? []),
  ]);
}

export { createNativeMediaModule } from "./media.ts";
export type { NativeMediaPlugin } from "./media.ts";
export { createNativeLocationModule } from "./location.ts";
export type { NativeLocationPlugin } from "./location.ts";
export { createNativePacksModule } from "./packs.ts";
export type { NativePacksPlugin } from "./packs.ts";
export { createNativeCourierModule } from "./courier.ts";
export type { NativeCourierPlugin } from "./courier.ts";
export type { BridgeModule } from "../assemble.ts";
export { createNativeNavModule } from "./nav.ts";
export type { NativeNavPlugin } from "./nav.ts";
export { createNativeDiagnosticsModule } from "./diagnostics.ts";
export type { NativeDiagnosticsPlugin } from "./diagnostics.ts";
export { createNativeUiModule } from "./ui.ts";
export type { NativeUiPlugin } from "./ui.ts";
export { createNativeAuthModule } from "./auth.ts";
export type { NativeAuthPlugin } from "./auth.ts";
export { createNativeSecureStoreModule } from "./secure-store.ts";
export type { NativeSecureStorePlugin } from "./secure-store.ts";
export { createNativeDeviceModule } from "./device.ts";
export type { NativeDevicePlugin } from "./device.ts";
export { createNativeLiveActivityModule } from "./live-activity.ts";
export type { NativeLiveActivityPlugin } from "./live-activity.ts";
