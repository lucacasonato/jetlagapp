import { describe, expect, it } from "vitest";
import { isBridgeError } from "../errors.ts";
import type { BridgeHello } from "../schemas.ts";
import { BRIDGE_VERSION } from "../version.ts";
import { createNativeBridge } from "./index.ts";

const hello: BridgeHello = {
  bridgeVersion: BRIDGE_VERSION,
  nativeBuild: "42",
  platform: "ios",
  osVersion: "18.4",
  locale: "en-GB",
  capabilities: ["liveUpdate.v1"],
};

describe("createNativeBridge", () => {
  it("builds the bridge from the shell's hello", async () => {
    const bridge = await createNativeBridge({
      plugin: { hello: () => Promise.resolve(hello) },
    });
    expect(await bridge.hello()).toEqual(hello);
    expect(bridge.capabilities.has("liveUpdate.v1")).toBe(true);
    expect(bridge.capabilities.has("share.v1")).toBe(false);
  });

  it("rejects an answer that isn't a hello", async () => {
    await expect(
      createNativeBridge({ plugin: { hello: () => Promise.resolve({}) } }),
    ).rejects.toThrow();
  });

  it("uses module implementations and stubs the rest", async () => {
    const bridge = await createNativeBridge({
      plugin: { hello: () => Promise.resolve(hello) },
      modules: [{
        capabilities: ["liveUpdate.v1"],
        groups: {
          liveUpdate: {
            current: () =>
              Promise.resolve({ bundleId: "b", builtIn: false, channel: null }),
          },
        },
        events: {},
      }],
    });
    expect((await bridge.liveUpdate.current()).bundleId).toBe("b");
    const error = await bridge.share.share({}).catch((e: unknown) => e);
    expect(isBridgeError(error, "unsupported")).toBe(true);
    expect((error as Error).message).toContain("not supported on ios");
  });
});
