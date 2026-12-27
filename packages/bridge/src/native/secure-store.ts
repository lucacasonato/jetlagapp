// `bridge.secureStore` for the native bridge (05 §4.6.2): small secrets, such
// as the session's refresh token, in the Keychain (iOS) or under a Keystore
// key (Android). Values are strings; the caller encodes anything else.
import { z } from "zod";
import type { BridgeModule } from "../assemble.ts";
import { SecureKey } from "../schemas.ts";
import { call, callVoid } from "./plugin.ts";

/** What the shell's plugin offers for the secure store. */
export interface NativeSecureStorePlugin {
  secureStoreGet?(options: { key: string }): Promise<unknown>;
  secureStoreSet?(options: { key: string; value: string }): Promise<unknown>;
  secureStoreDelete?(options: { key: string }): Promise<unknown>;
}

// Capacitor results are objects. A missing value is `null` or left out.
const Value = z.object({ value: z.string().nullish() });

export function createNativeSecureStoreModule(
  plugin: NativeSecureStorePlugin,
  advertised: ReadonlySet<string>,
): BridgeModule {
  if (
    !advertised.has("secureStore.v1") ||
    typeof plugin.secureStoreGet !== "function" ||
    typeof plugin.secureStoreSet !== "function" ||
    typeof plugin.secureStoreDelete !== "function"
  ) {
    return { capabilities: [], groups: {}, events: {} };
  }
  return {
    capabilities: ["secureStore.v1"],
    groups: {
      secureStore: {
        get: async (key) =>
          (await call(
            () => plugin.secureStoreGet!({ key: SecureKey.parse(key) }),
            Value,
          )).value ?? null,
        set: (key, value) =>
          callVoid(() =>
            plugin.secureStoreSet!({ key: SecureKey.parse(key), value })
          ),
        delete: (key) =>
          callVoid(() =>
            plugin.secureStoreDelete!({ key: SecureKey.parse(key) })
          ),
      },
    },
    events: {},
  };
}
