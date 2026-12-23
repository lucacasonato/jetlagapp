// Web implementation of the bridge (05 §1.7, §1.8). It implements what a
// browser can do and reports the rest as unsupported through `capabilities`.
import type { JetlagBridge } from "../bridge.ts";
import { BridgeError } from "../errors.ts";
import { BRIDGE_EVENTS, BRIDGE_METHODS } from "../protocol.ts";
import type { EventName } from "../protocol.ts";
import type { BridgeHello } from "../schemas.ts";
import { BRIDGE_VERSION } from "../version.ts";
import {
  createAppModule,
  createHapticsModule,
  createShareModule,
} from "./device.ts";
import type { FormatMessage } from "./device.ts";
import { webEnvFromGlobal } from "./env.ts";
import type { WebEnv } from "./env.ts";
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
}

type AnyFn = (...args: never[]) => unknown;

export function createWebBridge(options: WebBridgeOptions = {}): JetlagBridge {
  const env = options.env ?? webEnvFromGlobal();
  const modules: WebModule[] = [
    createLocationModule(env),
    createPushModule(env, options.push),
    createMediaModule(env),
    createShareModule(env, options.formatMessage),
    createHapticsModule(env),
    createAppModule(env),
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

  const unsupported = (capability: string | null, name: string) =>
    new BridgeError("unsupported", `${name} is not supported on web`, {
      ...(capability ? { capability } : {}),
    });

  const groups: Record<string, Record<string, unknown>> = {};
  for (const [name, def] of Object.entries(BRIDGE_METHODS)) {
    const [group, method] = name.split(".") as [string, string | undefined];
    if (method === undefined) continue; // hello
    const target = (groups[group] ??= {});
    const impl = modules
      .map((m) =>
        (m.groups as Record<string, Record<string, unknown>>)[group]?.[method]
      )
      .find((fn) => typeof fn === "function") as AnyFn | undefined;
    target[method] = impl ??
      ("sync" in def
        // Presentation-only calls with no return value fail loudly too, but
        // synchronously.
        ? () => {
          throw unsupported(def.capability, name);
        }
        : () => Promise.reject(unsupported(def.capability, name)));
  }

  const eventHandlers = new Map<string, WebModule["events"]>();
  for (const m of modules) {
    for (const name of Object.keys(m.events)) eventHandlers.set(name, m.events);
  }
  const eventGroups = new Set(
    Object.keys(BRIDGE_EVENTS).map((e) => e.split(".")[0]!),
  );
  for (const group of eventGroups) {
    (groups[group] ??= {})["addListener"] = (
      event: string,
      callback: never,
    ) => {
      const name = `${group}.${event}` as EventName;
      const def =
        (BRIDGE_EVENTS as Record<string, { capability: string }>)[name];
      const subscribe = eventHandlers.get(name)?.[name] as AnyFn | undefined;
      if (!def || !subscribe) {
        throw unsupported(def?.capability ?? null, name);
      }
      return (subscribe as (cb: never) => unknown)(callback);
    };
  }

  return {
    capabilities,
    hello: () => Promise.resolve(hello),
    ...groups,
  } as unknown as JetlagBridge;
}
