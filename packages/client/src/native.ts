// Starts the web layer inside a native shell: bridge hello, the boot
// self-check with `ready()`, and then the update check (05 §1.5, §1.7).
// Capacitor is the only thing this file knows about.
import { registerPlugin } from "@capacitor/core";
import { createNativeBridge, NATIVE_PLUGIN_NAME } from "@jetlag/bridge";
import type { JetlagBridge, NativeBridgePlugin } from "@jetlag/bridge";
import { runBootSelfCheck } from "./live-update/boot.ts";
import type { BootOutcome } from "./live-update/boot.ts";
import { shellChannel } from "./live-update/channel.ts";
import { checkForUpdate } from "./live-update/check.ts";
import type { FetchLike, UpdateCheckResult } from "./live-update/check.ts";
import { createLiveUpdateModule } from "./live-update/module.ts";
import { LIVE_UPDATE_PLUGIN_NAME } from "./live-update/port.ts";
import type { LiveUpdatePort } from "./live-update/port.ts";
import { createLiveUpdateState } from "./live-update/state.ts";
import type { KeyValueStorage } from "./live-update/state.ts";
import { createNativePushModule } from "./notifications/module.ts";
import { PUSH_PLUGIN_NAME } from "./notifications/port.ts";
import type { PushPort } from "./notifications/port.ts";

export interface NativeStartOptions {
  /** `https://api.example/v1/app/bundle` */
  manifestUrl: string;
  /** More boot checks that must pass before `ready()`; see `BootDeps.checks`. */
  checks?: readonly (() => Promise<void>)[];
  /** Called with the result of the background update check. */
  onUpdateCheck?: (result: UpdateCheckResult | { error: unknown }) => void;
}

export interface NativeStart {
  /** null when the shell didn't answer hello. */
  bridge: JetlagBridge | null;
  boot: BootOutcome;
}

interface Globals {
  localStorage?: KeyValueStorage;
  fetch: FetchLike;
}

export async function startNative(
  options: NativeStartOptions,
): Promise<NativeStart> {
  const globals = globalThis as unknown as Globals;
  const port = registerPlugin<LiveUpdatePort>(LIVE_UPDATE_PLUGIN_NAME);
  const plugin = registerPlugin<NativeBridgePlugin>(NATIVE_PLUGIN_NAME);
  const pushPort = registerPlugin<PushPort>(PUSH_PLUGIN_NAME);

  // The shell says which channel it follows (`production`, `beta`, `internal`).
  const channel = await shellChannel(port);

  let settle!: (outcome: BootOutcome) => void;
  const booted = new Promise<BootOutcome>((resolve) => (settle = resolve));
  // `bridge.liveUpdate.ready()` rejects when boot fails. Nobody may be
  // waiting yet, and that must not be an unhandled rejection.
  booted.catch(() => {});

  let bridge: JetlagBridge;
  try {
    bridge = await createNativeBridge({
      plugin,
      modules: [
        createLiveUpdateModule({
          port,
          channel,
          booted,
        }),
        createNativePushModule({ port: pushPort }),
      ],
    });
  } catch (error) {
    // No `ready()`: the plugin rolls back to the built-in bundle after its
    // timeout.
    const boot: BootOutcome = { status: "failed", error };
    settle(boot);
    return { bridge: null, boot };
  }

  let storage: KeyValueStorage | null = null;
  try {
    storage = globals.localStorage ?? null;
  } catch {
    // Blocked site data throws on access.
  }
  const state = createLiveUpdateState(storage);
  const boot = await runBootSelfCheck({
    bridge,
    port,
    state,
    ...(options.checks ? { checks: options.checks } : {}),
  });
  settle(boot);

  if (boot.status === "ready") {
    // Not awaited: the app starts now, the update applies on a later cold start.
    void bridge.hello().then((hello) => {
      if (channel === null) throw new Error("the shell has no update channel");
      return checkForUpdate({
        port,
        state,
        hello,
        manifestUrl: options.manifestUrl,
        channel,
        fetch: globals.fetch.bind(globalThis),
      });
    }).then(
      (result) => options.onUpdateCheck?.(result),
      (error: unknown) => options.onUpdateCheck?.({ error }),
    );
  }
  return { bridge, boot };
}
