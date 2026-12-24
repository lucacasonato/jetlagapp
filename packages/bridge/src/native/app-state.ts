// `app.stateChange` for the native bridge. The shells' web views report page
// visibility the way a browser does, so the event comes from the page and the
// shell only lists the capability.
import type { BridgeModule } from "../assemble.ts";
import type { AppStateChange } from "../schemas.ts";
import type { WebEnv } from "../web/env.ts";
import { createEmitter } from "../web/module.ts";

export function createNativeAppStateModule(
  env: Pick<WebEnv, "document">,
  advertised: ReadonlySet<string>,
): BridgeModule {
  const { document } = env;
  if (!advertised.has("app.stateChange.v1") || !document) {
    return { capabilities: [], groups: {}, events: {} };
  }
  const onVisibility = () =>
    states.emit({
      state: document.visibilityState === "hidden" ? "background" : "active",
    });
  const states = createEmitter<AppStateChange>({
    onFirst: () => document.addEventListener("visibilitychange", onVisibility),
    onLast: () =>
      document.removeEventListener("visibilitychange", onVisibility),
  });
  return {
    capabilities: ["app.stateChange.v1"],
    groups: {},
    events: { "app.stateChange": states.subscribe },
  };
}
