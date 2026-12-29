import { expect, test, vi } from "vitest";
import type { BridgeHello } from "../schemas.ts";
import { BRIDGE_VERSION } from "../version.ts";
import { createNativeBridge } from "./index.ts";

const hello = (capabilities: string[]): BridgeHello => ({
  bridgeVersion: BRIDGE_VERSION,
  nativeBuild: "42",
  platform: "ios",
  osVersion: "26.0",
  locale: "en-GB",
  capabilities,
});

test("haptics and the appearance go to the shell's plugin", async () => {
  const plugin = {
    hello: () => Promise.resolve(hello(["haptics.v1", "appearance.v1"])),
    hapticsImpact: vi.fn(() => Promise.resolve()),
    hapticsNotify: vi.fn(() => Promise.resolve()),
    hapticsSelection: vi.fn(() => Promise.resolve()),
    appearanceSet: vi.fn(() => Promise.resolve()),
  };
  const bridge = await createNativeBridge({ plugin });
  expect(bridge.capabilities.has("haptics.v1")).toBe(true);
  expect(bridge.capabilities.has("appearance.v1")).toBe(true);
  bridge.haptics.impact("light");
  bridge.haptics.impact("soft", 0.4);
  bridge.haptics.notify("success");
  bridge.haptics.selection();
  bridge.appearance.set("dark");
  expect(plugin.hapticsImpact).toHaveBeenCalledWith({ style: "light" });
  expect(plugin.hapticsImpact).toHaveBeenCalledWith({
    style: "soft",
    intensity: 0.4,
  });
  expect(plugin.hapticsNotify).toHaveBeenCalledWith({ kind: "success" });
  expect(plugin.hapticsSelection).toHaveBeenCalledOnce();
  expect(plugin.appearanceSet).toHaveBeenCalledWith({ mode: "dark" });
});

test("a failing call is swallowed", async () => {
  const bridge = await createNativeBridge({
    plugin: {
      hello: () => Promise.resolve(hello(["haptics.v1"])),
      hapticsImpact: () => Promise.reject(new Error("no engine")),
      hapticsNotify: () => {
        throw new Error("gone");
      },
      hapticsSelection: () => Promise.resolve(),
    },
  });
  expect(() => bridge.haptics.impact("heavy")).not.toThrow();
  expect(() => bridge.haptics.notify("error")).not.toThrow();
});

test("haptics stay callable on a shell without them; the appearance does not", async () => {
  const bridge = await createNativeBridge({
    plugin: { hello: () => Promise.resolve(hello([])) },
  });
  expect(bridge.capabilities.has("haptics.v1")).toBe(false);
  expect(() => bridge.haptics.selection()).not.toThrow();
  expect(() => bridge.appearance.set("light")).toThrowError(
    expect.objectContaining({ code: "unsupported" }),
  );
});
