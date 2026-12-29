// `bridge.haptics` and `bridge.appearance` for the native bridge. Haptics are
// the system feedback generators (05 §1.7); the appearance is the native
// chrome's light or dark style. Both are fire and forget.
import type { BridgeModule } from "../assemble.ts";
import type { Capability } from "../protocol.ts";
import type {
  AppearanceMode,
  HapticImpactStyle,
  HapticIntensity,
  HapticNotifyKind,
} from "../schemas.ts";

/** What the shell's plugin offers for haptics and the appearance. */
export interface NativeDevicePlugin {
  hapticsImpact?(
    options: { style: HapticImpactStyle; intensity?: HapticIntensity },
  ): Promise<void>;
  hapticsNotify?(options: { kind: HapticNotifyKind }): Promise<void>;
  hapticsSelection?(): Promise<void>;
  appearanceSet?(options: { mode: AppearanceMode }): Promise<void>;
}

/** Feedback has no result and nobody to tell when it fails. */
function quietly(run: () => Promise<unknown> | undefined): void {
  try {
    void run()?.catch(() => {});
  } catch {
    // Best effort.
  }
}

export function createNativeDeviceModule(
  plugin: NativeDevicePlugin,
  advertised: ReadonlySet<string>,
): BridgeModule {
  const capabilities: Capability[] = [];
  const haptics = advertised.has("haptics.v1") &&
    typeof plugin.hapticsImpact === "function" &&
    typeof plugin.hapticsNotify === "function" &&
    typeof plugin.hapticsSelection === "function";
  if (haptics) capabilities.push("haptics.v1");
  // Always callable, as on the web: a shell without them does nothing.
  const play = (run: () => Promise<void>) => {
    if (haptics) quietly(run);
  };
  const groups: BridgeModule["groups"] = {
    haptics: {
      impact: (style, intensity) =>
        play(() =>
          plugin.hapticsImpact!(
            intensity === undefined ? { style } : { style, intensity },
          )
        ),
      notify: (kind) => play(() => plugin.hapticsNotify!({ kind })),
      selection: () => play(() => plugin.hapticsSelection!()),
    },
  };
  if (
    advertised.has("appearance.v1") &&
    typeof plugin.appearanceSet === "function"
  ) {
    groups.appearance = {
      set: (mode) => quietly(() => plugin.appearanceSet!({ mode })),
    };
    capabilities.push("appearance.v1");
  }
  return { capabilities, groups, events: {} };
}
