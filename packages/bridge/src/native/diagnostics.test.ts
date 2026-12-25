import { describe, expect, it } from "vitest";
import { isBridgeError } from "../errors.ts";
import type { BridgeHello } from "../schemas.ts";
import { BRIDGE_VERSION } from "../version.ts";
import { createWebBridge } from "../web/index.ts";
import { fakeEnv } from "../web/test-env.ts";
import { createNativeBridge } from "./index.ts";
import type { NativeBridgePlugin } from "./index.ts";

const hello = (capabilities: string[]): BridgeHello => ({
  bridgeVersion: BRIDGE_VERSION,
  nativeBuild: "1",
  platform: "android",
  osVersion: "16",
  locale: "en",
  capabilities,
});

const plugin = (
  over: Partial<NativeBridgePlugin> = {},
): NativeBridgePlugin => ({
  hello: () => Promise.resolve(hello(["diagnostics.v1"])),
  diagnosticsLastSessionEnd: () =>
    Promise.resolve({ kind: "anr", at: "2026-12-25T10:00:00.000Z" }),
  diagnosticsWebViewCrashes: () => Promise.resolve({ count: 3 }),
  ...over,
});

describe("native diagnostics", () => {
  it("returns what the shell recorded", async () => {
    const bridge = await createNativeBridge({ plugin: plugin() });
    expect(bridge.capabilities.has("diagnostics.v1")).toBe(true);
    expect(await bridge.diagnostics.lastSessionEnd()).toEqual({
      kind: "anr",
      at: "2026-12-25T10:00:00.000Z",
    });
    expect(await bridge.diagnostics.webViewCrashes()).toBe(3);
  });

  it("allows a session end without a time", async () => {
    const bridge = await createNativeBridge({
      plugin: plugin({
        diagnosticsLastSessionEnd: () => Promise.resolve({ kind: "unknown" }),
      }),
    });
    expect(await bridge.diagnostics.lastSessionEnd()).toEqual({
      kind: "unknown",
    });
  });

  it("rejects answers outside the schema", async () => {
    const bridge = await createNativeBridge({
      plugin: plugin({
        diagnosticsLastSessionEnd: () =>
          Promise.resolve({ kind: "oom", at: "yesterday" }),
        diagnosticsWebViewCrashes: () => Promise.resolve({ count: -1 }),
      }),
    });
    await expect(bridge.diagnostics.lastSessionEnd()).rejects.toThrow();
    await expect(bridge.diagnostics.webViewCrashes()).rejects.toThrow();
  });

  it("turns a plugin error into a bridge error", async () => {
    const bridge = await createNativeBridge({
      plugin: plugin({
        diagnosticsWebViewCrashes: () =>
          Promise.reject({ code: "failed", message: "no store" }),
      }),
    });
    const error = await bridge.diagnostics.webViewCrashes().catch((e) => e);
    expect(isBridgeError(error, "failed")).toBe(true);
  });

  it("is unsupported when the shell doesn't advertise it", async () => {
    const bridge = await createNativeBridge({
      plugin: plugin({ hello: () => Promise.resolve(hello([])) }),
    });
    expect(bridge.capabilities.has("diagnostics.v1")).toBe(false);
    const error = await bridge.diagnostics.lastSessionEnd().catch((e) => e);
    expect(isBridgeError(error, "unsupported")).toBe(true);
  });
});

describe("web diagnostics", () => {
  it("says unknown and no crashes, without a capability", async () => {
    const bridge = createWebBridge({ env: fakeEnv() });
    expect(bridge.capabilities.has("diagnostics.v1")).toBe(false);
    expect(await bridge.diagnostics.lastSessionEnd()).toEqual({
      kind: "unknown",
    });
    expect(await bridge.diagnostics.webViewCrashes()).toBe(0);
  });
});
