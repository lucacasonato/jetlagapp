import { readFileSync } from "node:fs";
import { ALL_CAPABILITIES, NATIVE_PLUGIN_NAME } from "@jetlag/bridge";
import { describe, expect, it } from "vitest";
import config, { oneLinePem, updateChannel } from "../capacitor.config.ts";

const read = (path: string): string =>
  readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

const SWIFT_PLUGIN = "ios/App/App/Bridge/JetlagBridgePlugin.swift";
const KOTLIN_PLUGIN =
  "android/app/src/main/java/dev/lcas/jetlagapp/bridge/JetlagBridgePlugin.kt";

describe("live updates (05 §1.5)", () => {
  const liveUpdate = config.plugins?.["LiveUpdate"] as Record<string, unknown>;

  it("is self-hosted, with a ready timeout and our own cleanup", () => {
    expect(liveUpdate["autoUpdateStrategy"]).toBe("none");
    expect(liveUpdate["readyTimeout"]).toBe(10000);
    expect(liveUpdate["appId"]).toBeUndefined();
    // `autoDeleteBundles` would delete the last good bundle inside `ready()`,
    // before a rollback can restore it. The web layer cleans up instead.
    expect(liveUpdate["autoDeleteBundles"]).toBeUndefined();
  });

  it("follows the channel the binary was built for, not the bundle's", () => {
    expect(updateChannel(undefined)).toBe("internal");
    expect(updateChannel("")).toBe("internal");
    for (const channel of ["production", "beta", "internal"]) {
      expect(updateChannel(channel)).toBe(channel);
    }
    expect(() => updateChannel("prod")).toThrow("JETLAG_CHANNEL");
    // The same list as the api's.
    expect(
      readFileSync(
        new URL("../../../packages/api/src/bundle.ts", import.meta.url),
        "utf8",
      ),
    ).toContain('BUNDLE_CHANNELS = ["production", "beta", "internal"]');
    expect(typeof liveUpdate["defaultChannel"]).toBe("string");
  });

  it("verifies bundles with an RSA public key on one line", () => {
    const key = liveUpdate["publicKey"] as string;
    expect(key).toMatch(
      /^-----BEGIN PUBLIC KEY-----[A-Za-z0-9+/=]+-----END PUBLIC KEY-----$/,
    );
    expect(
      oneLinePem(
        "-----BEGIN PUBLIC KEY-----\nAB\nCD\n-----END PUBLIC KEY-----\n",
      ),
    ).toBe("-----BEGIN PUBLIC KEY-----ABCD-----END PUBLIC KEY-----");
  });
});

/** What both shells compile in, in the order they list it. */
const SHELL_CAPABILITIES = [
  "liveUpdate.v1",
  "push.events.v1",
  "push.local.v1",
  "push.permission.v1",
  "push.register.v1",
  "media.photo.v1",
  "media.video.v1",
  "media.library.v1",
  "media.audio.v1",
  "media.audioLevel.v1",
  "media.audioPause.v1",
  "media.upload.v1",
  "media.uploadEvents.v1",
  "media.localUrl.v1",
  "location.permission.v1",
  "location.foreground.v1",
  "location.session.v1",
  "location.fix.v1",
  "location.status.v1",
  "packs.v1",
  "courier.v1",
  "ui.native.v1",
  "ui.dateTimePicker.v1",
  "ui.openSettings.v1",
  "share.v1",
  "haptics.v1",
  "appearance.v1",
  "app.stateChange.v1",
  "diagnostics.v1",
  "auth.passkey.v1",
  "auth.google.v1",
  "secureStore.v1",
];

/**
 * The tab bar is the iOS shell's; Android has the web layer draw it and sends back events.
 * Sign in with Apple and the Live Activity are iOS only: Android uses the web flow for Apple
 * (a debug build with a dev issuer adds it in `AuthConfig`, outside the plugin).
 */
// `navstack.v1`: the native stack, listed unless it is switched off.
const IOS_ONLY = [
  "navstack.v1",
  "nav.v1",
  "liveActivity.v1",
  "auth.apple.v1",
];
const ANDROID_ONLY = ["nav.back.v1"];
const PLATFORM_CAPABILITIES = [...IOS_ONLY, ...ANDROID_ONLY];

describe("the bridge plugin", () => {
  it("is registered by name in both shells", () => {
    expect(read(SWIFT_PLUGIN)).toContain(`jsName = "${NATIVE_PLUGIN_NAME}"`);
    expect(read(KOTLIN_PLUGIN)).toMatch(
      new RegExp(`@CapacitorPlugin\\(\\s*name = "${NATIVE_PLUGIN_NAME}"`),
    );
    expect(
      read("android/app/src/main/java/dev/lcas/jetlagapp/MainActivity.java"),
    ).toContain("registerPlugin(JetlagBridgePlugin.class)");
    expect(read("ios/App/App/Bridge/JetlagViewController.swift")).toContain(
      "registerPluginInstance(JetlagBridgePlugin())",
    );
  });

  it("reports only capabilities the bridge defines, the same in both shells", () => {
    const shells = [
      { text: read(SWIFT_PLUGIN), own: IOS_ONLY },
      { text: read(KOTLIN_PLUGIN), own: ANDROID_ONLY },
    ];
    for (const { text, own } of shells) {
      const ids = [...text.matchAll(/"([a-zA-Z]+(?:\.[a-zA-Z]+)*\.v\d+)"/g)]
        .map((m) => m[1]!);
      expect(ids.filter((id) => !PLATFORM_CAPABILITIES.includes(id))).toEqual(
        SHELL_CAPABILITIES,
      );
      expect(ids.filter((id) => PLATFORM_CAPABILITIES.includes(id))).toEqual(
        own,
      );
      for (const id of ids) expect(ALL_CAPABILITIES).toContain(id);
    }
  });
});
