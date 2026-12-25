// `bridge.nav` for the native bridge (05 §1.4). iOS: the shell's native tab
// bar. Android: the back request, plain and predictive. A shell lists the
// capability it implements: `nav.v1` for the tab bar, `nav.back.v1` for back.
import { z } from "zod";
import type { BridgeModule } from "../assemble.ts";
import type { Capability, EventName } from "../protocol.ts";
import { BackProgress, NavSelect } from "../schemas.ts";
import type { NativeTab } from "../schemas.ts";
import { callVoid, listen } from "./plugin.ts";
import type { NativeListenable } from "./plugin.ts";

/** What the shell's plugin offers for navigation chrome. */
export interface NativeNavPlugin extends NativeListenable {
  navSetTabs?(options: { tabs: NativeTab[] }): Promise<void>;
  navSelect?(options: { id: string }): Promise<void>;
  navSetTabBarHidden?(options: { hidden: boolean }): Promise<void>;
  navExitApp?(): Promise<void>;
  navSetBackHandled?(options: { handled: boolean }): Promise<void>;
}

const Empty = z.object({});

/** Presentation calls have no result and no caller to tell. */
function fireAndForget(run: () => Promise<unknown>): void {
  void callVoid(run).catch(() => {});
}

export function createNativeNavModule(
  plugin: NativeNavPlugin,
  advertised: ReadonlySet<string>,
): BridgeModule {
  const group: NonNullable<BridgeModule["groups"]["nav"]> = {};
  const events: BridgeModule["events"] = {};
  const capabilities: Capability[] = [];
  const canListen = typeof plugin.addListener === "function";
  const forward = (name: EventName, native: string, schema: z.ZodType) => {
    (events as Record<string, unknown>)[name] = (
      cb: (value: unknown) => void,
    ) => listen(plugin, native, schema, cb);
  };

  if (
    advertised.has("nav.v1") && canListen &&
    typeof plugin.navSetTabs === "function" &&
    typeof plugin.navSelect === "function" &&
    typeof plugin.navSetTabBarHidden === "function"
  ) {
    group.setTabs = (tabs) => fireAndForget(() => plugin.navSetTabs!({ tabs }));
    group.select = (id) => fireAndForget(() => plugin.navSelect!({ id }));
    group.setTabBarHidden = (hidden) =>
      fireAndForget(() => plugin.navSetTabBarHidden!({ hidden }));
    forward("nav.tabSelect", "navTabSelect", NavSelect);
    forward("nav.tabReselect", "navTabReselect", NavSelect);
    capabilities.push("nav.v1");
  }

  if (
    advertised.has("nav.back.v1") && canListen &&
    typeof plugin.navExitApp === "function"
  ) {
    group.exitApp = () => fireAndForget(() => plugin.navExitApp!());
    // A shell from before this call keeps its callback on while the page
    // listens, which is what the page would ask for anyway.
    group.setBackHandled = (handled) =>
      fireAndForget(() =>
        plugin.navSetBackHandled?.({ handled }) ?? Promise.resolve()
      );
    forward("nav.back", "navBack", Empty);
    forward("nav.backProgress", "navBackProgress", BackProgress);
    forward("nav.backCommit", "navBackCommit", Empty);
    forward("nav.backCancel", "navBackCancel", Empty);
    capabilities.push("nav.back.v1");
  }
  return { capabilities, groups: { nav: group }, events };
}
