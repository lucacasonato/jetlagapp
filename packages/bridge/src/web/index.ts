// Web implementation of the bridge (05 §1.7, §1.8). It implements what a
// browser can do and reports the rest as unsupported through `capabilities`.
import { assembleBridge } from "../assemble.ts";
import type { JetlagBridge } from "../bridge.ts";
import type { BridgeHello } from "../schemas.ts";
import { BRIDGE_VERSION } from "../version.ts";
import {
  createAppModule,
  createDiagnosticsModule,
  createHapticsModule,
  createShareModule,
} from "./device.ts";
import type { FormatMessage } from "./device.ts";
import { webEnvFromGlobal } from "./env.ts";
import type { WebEnv } from "./env.ts";
import { createAuthModule } from "./auth.ts";
import { createLocationModule } from "./location.ts";
import { createMediaModule } from "./media.ts";
import type { WebModule } from "./module.ts";
import { createPushModule } from "./push.ts";
import type { WebPushOptions } from "./push.ts";

export type { WebEnv } from "./env.ts";
export { webEnvFromGlobal } from "./env.ts";
export type { FormatMessage } from "./device.ts";
export type { WebPushOptions } from "./push.ts";

export interface WebBridgeOptions {
  /** Browser APIs. Defaults to the globals of the current page. */
  env?: WebEnv;
  /** Enables `push.register` on the web. */
  push?: WebPushOptions;
  /**
   * Renders a message key for the system share sheet. The browser has no
   * native catalog, so without this only URLs are shared.
   */
  formatMessage?: FormatMessage;
  /**
   * More modules, for what only the app can provide on the web: push events
   * and offline packs both go through its service worker (CLI-05). They are
   * added after the built-in ones.
   */
  modules?: WebModule[];
}

export function createWebBridge(options: WebBridgeOptions = {}): JetlagBridge {
  const env = options.env ?? webEnvFromGlobal();
  const modules: WebModule[] = [
    createAuthModule(env),
    createLocationModule(env),
    createPushModule(env, options.push),
    createMediaModule(env),
    createShareModule(env, options.formatMessage),
    createHapticsModule(env),
    createAppModule(env),
    createDiagnosticsModule(),
    ...(options.modules ?? []),
  ];

  const capabilities = new Set(modules.flatMap((m) => m.capabilities));
  const hello: BridgeHello = {
    bridgeVersion: BRIDGE_VERSION,
    nativeBuild: "web",
    platform: "web",
    osVersion: "unknown",
    locale: env.navigator.language,
    capabilities: [...capabilities].sort(),
  };
  return assembleBridge(hello, modules);
}
