import type { z } from "zod";
import type { Handle, JetlagBridge } from "../bridge.ts";
import type { BRIDGE_EVENTS, Capability, EventName } from "../protocol.ts";

type GroupName = Exclude<keyof JetlagBridge, "capabilities" | "hello">;

type EventPayload<E extends EventName> = z.infer<
  (typeof BRIDGE_EVENTS)[E]["payload"]
>;

export type Subscribe<E extends EventName> = (
  callback: (payload: EventPayload<E>) => void,
) => Handle;

/**
 * One slice of the web bridge. A module that finds its browser API missing
 * returns no capabilities and no members, and the assembly fills in
 * "unsupported" stubs for everything it doesn't provide.
 */
export interface WebModule {
  capabilities: Capability[];
  groups: {
    [G in GroupName]?: Partial<Omit<JetlagBridge[G], "addListener">>;
  };
  events: { [E in EventName]?: Subscribe<E> };
}

export const emptyModule = (): WebModule => ({
  capabilities: [],
  groups: {},
  events: {},
});

/** Fan-out with hooks for the first subscriber and the last one leaving. */
export function createEmitter<T>(
  hooks: { onFirst?: () => void; onLast?: () => void } = {},
) {
  const callbacks = new Set<(value: T) => void>();
  return {
    get size() {
      return callbacks.size;
    },
    emit(value: T) {
      for (const cb of [...callbacks]) cb(value);
    },
    subscribe(callback: (value: T) => void): Handle {
      // Wrap so the same function can be subscribed twice.
      const entry = (value: T) => callback(value);
      callbacks.add(entry);
      if (callbacks.size === 1) hooks.onFirst?.();
      return {
        remove() {
          if (!callbacks.delete(entry)) return;
          if (callbacks.size === 0) hooks.onLast?.();
        },
      };
    },
  };
}
