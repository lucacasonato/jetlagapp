// Share, haptics and app lifecycle on the web (05 §1.7, §1.8).
import { BridgeError } from "../errors.ts";
import type {
  AppStateChange,
  HapticImpactStyle,
  HapticNotifyKind,
  NetworkChange,
  SharePayload,
  ShareResult,
} from "../schemas.ts";
import type { WebEnv } from "./env.ts";
import { createEmitter, emptyModule } from "./module.ts";
import type { WebModule } from "./module.ts";

export type FormatMessage = (
  key: string,
  args: Record<string, unknown>,
) => string;

// Vibration patterns in milliseconds (the Vibration API takes numbers).
const IMPACT: Record<HapticImpactStyle, number> = {
  light: 10,
  medium: 20,
  heavy: 40,
  soft: 8,
  rigid: 30,
};
const NOTIFY: Record<HapticNotifyKind, number[]> = {
  success: [20, 40, 20],
  warning: [30, 50, 30],
  error: [50, 50, 50, 50, 50],
};
const SELECTION = 5;

export function createShareModule(
  env: WebEnv,
  formatMessage: FormatMessage | undefined,
): WebModule {
  const nav = env.navigator;
  if (!nav.share) return emptyModule();
  const share = async (payload: SharePayload): Promise<ShareResult> => {
    // Web has no catalog on this side of the bridge, so the caller supplies
    // one. Without it only the URL is shared.
    const text = payload.textKey && formatMessage
      ? formatMessage(payload.textKey, payload.args ?? {})
      : undefined;
    try {
      await nav.share!({
        ...(payload.url ? { url: payload.url } : {}),
        ...(text ? { text } : {}),
      });
      return { completed: true };
    } catch (e) {
      if ((e as { name?: string }).name === "AbortError") {
        return { completed: false };
      }
      throw new BridgeError("failed", "share failed", { cause: e });
    }
  };
  return {
    capabilities: ["share.v1"],
    groups: { share: { share } },
    events: {},
  };
}

/** Always callable. The capability is only reported where the device vibrates. */
export function createHapticsModule(env: WebEnv): WebModule {
  const vibrate = (pattern: number | number[]) => {
    try {
      env.navigator.vibrate?.(pattern);
    } catch {
      // Haptics are best effort.
    }
  };
  return {
    capabilities: env.navigator.vibrate ? ["haptics.v1"] : [],
    groups: {
      haptics: {
        // A vibration has no strength on the web: a weaker impact is shorter.
        impact: (style, intensity) =>
          vibrate(Math.max(1, Math.round(IMPACT[style] * (intensity ?? 1)))),
        notify: (kind) => vibrate(NOTIFY[kind]),
        selection: () => vibrate(SELECTION),
      },
    },
    events: {},
  };
}

export function createAppModule(env: WebEnv): WebModule {
  const module = emptyModule();
  const { document, window } = env;

  if (document) {
    const states = createEmitter<AppStateChange>({
      onFirst: () =>
        document.addEventListener("visibilitychange", onVisibility),
      onLast: () =>
        document.removeEventListener("visibilitychange", onVisibility),
    });
    const onVisibility = () =>
      states.emit({
        state: document.visibilityState === "hidden" ? "background" : "active",
      });
    module.events["app.stateChange"] = states.subscribe;
    module.capabilities.push("app.stateChange.v1");
  }

  if (window) {
    const network = createEmitter<NetworkChange>({
      onFirst() {
        window.addEventListener("online", onOnline);
        window.addEventListener("offline", onOffline);
      },
      onLast() {
        window.removeEventListener("online", onOnline);
        window.removeEventListener("offline", onOffline);
      },
    });
    const onOnline = () =>
      network.emit({ online: true, connection: "unknown" });
    const onOffline = () => network.emit({ online: false, connection: "none" });
    module.events["app.networkChange"] = network.subscribe;
    module.capabilities.push("app.networkChange.v1");
  }

  const wakeLock = env.navigator.wakeLock;
  if (wakeLock && document) {
    let wanted = false;
    let sentinel: { release(): Promise<void> } | null = null;
    const acquire = async () => {
      if (!wanted || sentinel || document.visibilityState === "hidden") return;
      try {
        sentinel = await wakeLock.request("screen");
        if (!wanted) await release();
      } catch {
        sentinel = null;
      }
    };
    const release = async () => {
      const s = sentinel;
      sentinel = null;
      await s?.release().catch(() => {});
    };
    // The browser drops the lock when the page is hidden. Take it again.
    const onVisibility = () => {
      if (document.visibilityState === "hidden") sentinel = null;
      else void acquire();
    };
    module.groups.app = {
      keepAwake(on) {
        if (on === wanted) return;
        wanted = on;
        if (on) {
          document.addEventListener("visibilitychange", onVisibility);
          void acquire();
        } else {
          document.removeEventListener("visibilitychange", onVisibility);
          void release();
        }
      },
    };
    module.capabilities.push("app.keepAwake.v1");
  }
  return module;
}

/**
 * A browser can't tell how its page ended and has no web view to lose, so the
 * answers are fixed: "unknown" and no crashes. Always callable, with no
 * capability: the native shells know better (05 §9.4).
 */
export function createDiagnosticsModule(): WebModule {
  return {
    capabilities: [],
    groups: {
      diagnostics: {
        lastSessionEnd: () => Promise.resolve({ kind: "unknown" }),
        webViewCrashes: () => Promise.resolve(0),
      },
    },
    events: {},
  };
}
