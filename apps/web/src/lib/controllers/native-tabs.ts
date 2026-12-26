// The page's side of the native tab bar (05 §1.4). One screen layout at a time
// owns the bar: the app tabs, the game tabs, or none (the plain screens). The
// shell has one bar, so layouts that replace each other must not clear what
// the next one has just set, whatever order Svelte tears down and mounts them.

import type {
  NativeTabsController,
  NativeTabsHandlers as UiHandlers,
  NativeTabsPort,
  NavItem,
} from "@jetlag/ui";

/** `connectNativeTabs` from `@jetlag/ui`, passed in so this file stays free of components. */
export type ConnectNativeTabs = (
  port: NativeTabsPort,
  handlers: UiHandlers,
) => NativeTabsController | null;

export interface NativeTabsHandlers {
  onSelect(id: string): void;
  onReselect(id: string): void;
}

/** What one layout holds while it is on screen. */
export interface NativeTabsClaim {
  /** Sends the tabs. An empty list hides the bar. */
  setItems(items: readonly NavItem[]): void;
  select(id: string): void;
  /** Gives the bar up. Clears it only if no other layout has taken it since. */
  release(): void;
}

export interface NativeTabsHub {
  claim(handlers: NativeTabsHandlers): NativeTabsClaim;
}

/**
 * The hub for a shell with a native bar, or `null` where the app draws its
 * own (web, Android).
 */
export function createNativeTabsHub(
  port: NativeTabsPort,
  connectNativeTabs: ConnectNativeTabs,
): NativeTabsHub | null {
  let current: { handlers: NativeTabsHandlers } | undefined;
  const controller: NativeTabsController | null = connectNativeTabs(port, {
    onSelect: (id) => current?.handlers.onSelect(id),
    onReselect: (id) => current?.handlers.onReselect(id),
  });
  if (controller === null) return null;
  return {
    claim(handlers) {
      const mine = { handlers };
      current = mine;
      return {
        setItems(items) {
          if (current === mine) controller.setItems(items);
        },
        select(id) {
          if (current === mine) controller.select(id);
        },
        release() {
          if (current !== mine) return;
          current = undefined;
          controller.setItems([]);
        },
      };
    },
  };
}

const hubs = new WeakMap<object, NativeTabsHub | null>();

/** One hub per bridge, shared by every layout. */
export function nativeTabsHub(
  port: NativeTabsPort,
  connectNativeTabs: ConnectNativeTabs,
): NativeTabsHub | null {
  let hub = hubs.get(port);
  if (hub === undefined) {
    hub = createNativeTabsHub(port, connectNativeTabs);
    hubs.set(port, hub);
  }
  return hub;
}
