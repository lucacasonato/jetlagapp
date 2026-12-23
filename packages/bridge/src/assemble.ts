// Builds a `JetlagBridge` from a hello and the modules that implement parts of
// it. Shared by the web bridge and the native bridge: whatever no module
// provides is an "unsupported" stub, so screens never branch on platform.
import type { JetlagBridge } from "./bridge.ts";
import { BridgeError } from "./errors.ts";
import { BRIDGE_EVENTS, BRIDGE_METHODS } from "./protocol.ts";
import type { EventName } from "./protocol.ts";
import type { BridgeHello } from "./schemas.ts";
import type { WebModule } from "./web/module.ts";

type AnyFn = (...args: never[]) => unknown;

/** A part of the bridge, implemented in TypeScript for one platform. */
export type BridgeModule = WebModule;

export function assembleBridge(
  hello: BridgeHello,
  modules: BridgeModule[],
): JetlagBridge {
  const capabilities: ReadonlySet<string> = new Set(hello.capabilities);

  const unsupported = (capability: string | null, name: string) =>
    new BridgeError(
      "unsupported",
      `${name} is not supported on ${hello.platform}`,
      {
        ...(capability ? { capability } : {}),
      },
    );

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

  const eventHandlers = new Map<string, BridgeModule["events"]>();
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
