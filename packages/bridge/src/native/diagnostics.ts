// `bridge.diagnostics` for the native bridge (05 §9.4): how the previous
// session ended, and how often the shell's web view lost its content process.
// The shell records both natively, so they are there before the page loads.
import { z } from "zod";
import type { BridgeModule } from "../assemble.ts";
import { SessionEnd } from "../schemas.ts";
import { call } from "./plugin.ts";

/** What the shell's plugin offers for diagnostics. */
export interface NativeDiagnosticsPlugin {
  diagnosticsLastSessionEnd?(): Promise<unknown>;
  diagnosticsWebViewCrashes?(): Promise<unknown>;
}

const Count = z.object({ count: z.number().int().nonnegative() });

export function createNativeDiagnosticsModule(
  plugin: NativeDiagnosticsPlugin,
  advertised: ReadonlySet<string>,
): BridgeModule {
  if (
    !advertised.has("diagnostics.v1") ||
    typeof plugin.diagnosticsLastSessionEnd !== "function" ||
    typeof plugin.diagnosticsWebViewCrashes !== "function"
  ) {
    return { capabilities: [], groups: {}, events: {} };
  }
  return {
    capabilities: ["diagnostics.v1"],
    groups: {
      diagnostics: {
        lastSessionEnd: () =>
          call(() => plugin.diagnosticsLastSessionEnd!(), SessionEnd),
        webViewCrashes: async () =>
          (await call(() => plugin.diagnosticsWebViewCrashes!(), Count)).count,
      },
    },
    events: {},
  };
}
