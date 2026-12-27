import { describe, expect, it } from "vitest";
import { isBridgeError } from "../errors.ts";
import type { BridgeHello } from "../schemas.ts";
import { BRIDGE_VERSION } from "../version.ts";
import { createNativeBridge } from "./index.ts";
import type { NativeBridgePlugin } from "./index.ts";

const hello = (capabilities: string[]): BridgeHello => ({
  bridgeVersion: BRIDGE_VERSION,
  nativeBuild: "1",
  platform: "ios",
  osVersion: "26.0",
  locale: "en",
  capabilities,
});

/** A shell whose secure store is a map. */
function shell(over: Partial<NativeBridgePlugin> = {}) {
  const values = new Map<string, string>();
  const plugin: NativeBridgePlugin = {
    hello: () => Promise.resolve(hello(["secureStore.v1"])),
    secureStoreGet: ({ key }) =>
      Promise.resolve(values.has(key) ? { value: values.get(key) } : {}),
    secureStoreSet: ({ key, value }) => {
      values.set(key, value);
      return Promise.resolve();
    },
    secureStoreDelete: ({ key }) => {
      values.delete(key);
      return Promise.resolve();
    },
    ...over,
  };
  return { plugin, values };
}

describe("native secure store", () => {
  it("sets, gets and deletes a value", async () => {
    const { plugin, values } = shell();
    const bridge = await createNativeBridge({ plugin });
    expect(bridge.capabilities.has("secureStore.v1")).toBe(true);
    expect(await bridge.secureStore.get("session")).toBeNull();
    await bridge.secureStore.set("session", '{"a":1}');
    expect(values.get("session")).toBe('{"a":1}');
    expect(await bridge.secureStore.get("session")).toBe('{"a":1}');
    await bridge.secureStore.delete("session");
    expect(await bridge.secureStore.get("session")).toBeNull();
  });

  it("reads an explicit null as no value", async () => {
    const { plugin } = shell({
      secureStoreGet: () => Promise.resolve({ value: null }),
    });
    const bridge = await createNativeBridge({ plugin });
    expect(await bridge.secureStore.get("session")).toBeNull();
  });

  it("refuses a key outside the schema before calling the shell", async () => {
    let called = false;
    const { plugin } = shell({
      secureStoreSet: () => {
        called = true;
        return Promise.resolve();
      },
    });
    const bridge = await createNativeBridge({ plugin });
    await expect(bridge.secureStore.set("Bad key", "x")).rejects.toThrow();
    expect(called).toBe(false);
  });

  it("turns a plugin error into a bridge error", async () => {
    const { plugin } = shell({
      secureStoreSet: () =>
        Promise.reject({ code: "failed", message: "keychain locked" }),
    });
    const bridge = await createNativeBridge({ plugin });
    const error = await bridge.secureStore.set("session", "x").catch((e) => e);
    expect(isBridgeError(error, "failed")).toBe(true);
  });

  it("is unsupported when the shell doesn't advertise it", async () => {
    const { plugin } = shell({ hello: () => Promise.resolve(hello([])) });
    const bridge = await createNativeBridge({ plugin });
    expect(bridge.capabilities.has("secureStore.v1")).toBe(false);
    const error = await bridge.secureStore.get("session").catch((e) => e);
    expect(isBridgeError(error, "unsupported")).toBe(true);
  });
});
