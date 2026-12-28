// `bridge.navstack` for the iOS shell: the native navigation stack (05 §1.4).
// The shell lists `navstack.v1` only while the stack is switched on.
import { z } from "zod";
import type { BridgeModule } from "../assemble.ts";
import type { EventName } from "../protocol.ts";
import { NavStackBarItemTap, NavStackPop } from "../schemas.ts";
import type { NavStackEntry } from "../schemas.ts";
import { callVoid, listen } from "./plugin.ts";
import type { NativeListenable } from "./plugin.ts";

/** What the shell's plugin offers for the native stack. */
export interface NativeNavStackPlugin extends NativeListenable {
  navstackCover?(): Promise<void>;
  navstackUncover?(): Promise<void>;
  navstackPush?(options: { entry: NavStackEntry }): Promise<void>;
  navstackReplace?(options: { entry: NavStackEntry }): Promise<void>;
  navstackReset?(options: { entries: NavStackEntry[] }): Promise<void>;
  navstackFreeze?(): Promise<void>;
  navstackThaw?(): Promise<void>;
  navstackCapture?(options: { index: number }): Promise<void>;
  navstackPop?(options: { count: number }): Promise<void>;
  navstackUpdate?(options: { entry: NavStackEntry }): Promise<void>;
  navstackSetBackGuarded?(options: { guarded: boolean }): Promise<void>;
}

const Empty = z.object({});

/** Presentation calls have no result and no caller to tell. */
function fireAndForget(run: () => Promise<unknown>): void {
  void callVoid(run).catch(() => {});
}

export function createNativeNavStackModule(
  plugin: NativeNavStackPlugin,
  advertised: ReadonlySet<string>,
): BridgeModule {
  if (
    !advertised.has("navstack.v1") ||
    typeof plugin.addListener !== "function" ||
    typeof plugin.navstackPush !== "function"
  ) {
    return { capabilities: [], groups: {}, events: {} };
  }
  const p = plugin as Required<NativeNavStackPlugin>;
  const events: BridgeModule["events"] = {};
  const forward = (name: EventName, native: string, schema: z.ZodType) => {
    (events as Record<string, unknown>)[name] = (
      cb: (value: unknown) => void,
    ) => listen(plugin, native, schema, cb);
  };
  forward("navstack.didPop", "navstackDidPop", NavStackPop);
  forward("navstack.backRequested", "navstackBackRequested", Empty);
  forward("navstack.barItem", "navstackBarItem", NavStackBarItemTap);
  return {
    capabilities: ["navstack.v1"],
    groups: {
      navstack: {
        cover: () => callVoid(() => p.navstackCover()),
        uncover: () => fireAndForget(() => p.navstackUncover()),
        push: (entry) => callVoid(() => p.navstackPush({ entry })),
        replace: (entry) => callVoid(() => p.navstackReplace({ entry })),
        reset: (entries) => callVoid(() => p.navstackReset({ entries })),
        freeze: () => callVoid(() => p.navstackFreeze()),
        thaw: () => fireAndForget(() => p.navstackThaw()),
        capture: (index) => callVoid(() => p.navstackCapture({ index })),
        pop: (count) => callVoid(() => p.navstackPop({ count })),
        update: (entry) => fireAndForget(() => p.navstackUpdate({ entry })),
        setBackGuarded: (guarded) =>
          fireAndForget(() => p.navstackSetBackGuarded({ guarded })),
      },
    },
    events,
  };
}
