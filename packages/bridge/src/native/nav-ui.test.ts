import { describe, expect, it, vi } from "vitest";
import { isBridgeError } from "../errors.ts";
import type { BridgeHello, NativeAlert, NativeTab } from "../schemas.ts";
import { BRIDGE_VERSION } from "../version.ts";
import { createNativeBridge } from "./index.ts";
import type { NativeBridgePlugin } from "./index.ts";

const hello = (capabilities: string[]): BridgeHello => ({
  bridgeVersion: BRIDGE_VERSION,
  nativeBuild: "1",
  platform: "ios",
  osVersion: "26",
  locale: "en",
  capabilities,
});

/** A plugin with an event bus, like Capacitor's. */
function plugin(
  capabilities: string[],
  over: Partial<NativeBridgePlugin> = {},
) {
  const listeners = new Map<string, (payload: unknown) => void>();
  const base: NativeBridgePlugin = {
    hello: () => Promise.resolve(hello(capabilities)),
    addListener: (event, callback) => {
      listeners.set(event, callback);
      return Promise.resolve({
        remove: () => {
          listeners.delete(event);
          return Promise.resolve();
        },
      });
    },
    ...over,
  };
  return {
    plugin: base,
    emit: (e: string, p: unknown) => listeners.get(e)?.(p),
  };
}

const tabs: NativeTab[] = [
  {
    id: "map",
    messageKey: "native.tab.map",
    icon: "nav.map",
    badge: null,
    dot: false,
  },
  {
    id: "chat",
    messageKey: "native.tab.chat",
    icon: "nav.chat",
    badge: 3,
    dot: false,
  },
];

describe("native nav", () => {
  it("sends tabs, selection and visibility, and forwards tab events", async () => {
    const navSetTabs = vi.fn(() => Promise.resolve());
    const navSelect = vi.fn(() => Promise.resolve());
    const navSetTabBarHidden = vi.fn(() => Promise.resolve());
    const { plugin: p, emit } = plugin(["nav.v1"], {
      navSetTabs,
      navSelect,
      navSetTabBarHidden,
    });
    const bridge = await createNativeBridge({ plugin: p });
    expect(bridge.capabilities.has("nav.v1")).toBe(true);
    bridge.nav.setTabs(tabs);
    bridge.nav.select("chat");
    bridge.nav.setTabBarHidden(true);
    expect(navSetTabs).toHaveBeenCalledWith({ tabs });
    expect(navSelect).toHaveBeenCalledWith({ id: "chat" });
    expect(navSetTabBarHidden).toHaveBeenCalledWith({ hidden: true });

    const selected: string[] = [];
    const reselected: string[] = [];
    bridge.nav.addListener("tabSelect", (e) => selected.push(e.id));
    bridge.nav.addListener("tabReselect", (e) => reselected.push(e.id));
    emit("navTabSelect", { id: "chat" });
    emit("navTabReselect", { id: "map" });
    emit("navTabSelect", { nope: 1 });
    expect(selected).toEqual(["chat"]);
    expect(reselected).toEqual(["map"]);
  });

  it("does not throw when the shell rejects a presentation call", async () => {
    const { plugin: p } = plugin(["nav.v1"], {
      navSetTabs: () => Promise.reject(new Error("no chrome")),
      navSelect: () => Promise.resolve(),
      navSetTabBarHidden: () => Promise.resolve(),
    });
    const bridge = await createNativeBridge({ plugin: p });
    expect(() => bridge.nav.setTabs(tabs)).not.toThrow();
    await Promise.resolve();
  });

  it("forwards back events and exits the app", async () => {
    const navExitApp = vi.fn(() => Promise.resolve());
    const navSetBackHandled = vi.fn((_: { handled: boolean }) =>
      Promise.resolve()
    );
    const { plugin: p, emit } = plugin(["nav.back.v1"], {
      navExitApp,
      navSetBackHandled,
    });
    const bridge = await createNativeBridge({ plugin: p });
    expect(bridge.capabilities.has("nav.back.v1")).toBe(true);
    expect(bridge.capabilities.has("nav.v1")).toBe(false);
    const seen: string[] = [];
    bridge.nav.addListener("back", () => seen.push("back"));
    bridge.nav.addListener(
      "backProgress",
      (e) => seen.push(`progress ${e.progress} ${e.edge}`),
    );
    bridge.nav.addListener("backCommit", () => seen.push("commit"));
    bridge.nav.addListener("backCancel", () => seen.push("cancel"));
    emit("navBack", {});
    emit("navBackProgress", { progress: 0.4, edge: "left" });
    emit("navBackProgress", { progress: 3, edge: "left" });
    emit("navBackCommit", {});
    emit("navBackCancel", {});
    expect(seen).toEqual(["back", "progress 0.4 left", "commit", "cancel"]);
    bridge.nav.exitApp();
    expect(navExitApp).toHaveBeenCalled();
    bridge.nav.setBackHandled(true);
    expect(navSetBackHandled).toHaveBeenCalledWith({ handled: true });
    expect(() => bridge.nav.setTabs(tabs)).toThrow(/not supported/);
  });

  it("accepts setBackHandled from a shell that does not have it", async () => {
    const { plugin: p } = plugin(["nav.back.v1"], {
      navExitApp: () => Promise.resolve(),
    });
    const bridge = await createNativeBridge({ plugin: p });
    expect(() => bridge.nav.setBackHandled(true)).not.toThrow();
  });

  it("reports nav as unsupported when the shell lists nothing", async () => {
    const { plugin: p } = plugin([]);
    const bridge = await createNativeBridge({ plugin: p });
    expect(() => bridge.nav.select("map")).toThrow(/not supported/);
    expect(() => bridge.nav.addListener("tabSelect", () => {})).toThrow();
  });
});

describe("native ui and share", () => {
  const alert: NativeAlert = {
    titleKey: "native.check.title",
    args: {},
    actions: [
      { id: "no", labelKey: "native.common.cancel", style: "cancel" },
      { id: "yes", labelKey: "native.common.ok", style: "default" },
    ],
  };

  it("validates what the shell answers", async () => {
    const uiAlert = vi.fn(() => Promise.resolve({ id: "yes" }));
    const { plugin: p } = plugin(
      [
        "ui.native.v1",
        "ui.dateTimePicker.v1",
        "ui.openSettings.v1",
        "share.v1",
      ],
      {
        uiAlert,
        uiActionSheet: () => Promise.resolve({ index: 1 }),
        uiMenu: () => Promise.resolve({ id: null }),
        uiPickDateTime: () =>
          Promise.resolve({ value: "2026-12-24T10:00:00+01:00[Europe/Paris]" }),
        uiOpenSettings: () => Promise.resolve(),
        shareShare: () => Promise.resolve({ completed: true }),
      },
    );
    const bridge = await createNativeBridge({ plugin: p });
    expect(await bridge.ui.alert(alert)).toBe("yes");
    expect(uiAlert).toHaveBeenCalledWith({ alert });
    expect(
      await bridge.ui.actionSheet({ args: {}, actions: alert.actions }),
    ).toBe(1);
    expect(
      await bridge.ui.menu({
        args: {},
        items: alert.actions,
        anchor: { x: 1, y: 2, width: 3, height: 4 },
      }),
    ).toBeNull();
    expect(
      await bridge.ui.pickDateTime({
        value: "2026-12-24T09:00:00+01:00[Europe/Paris]" as never,
        zone: "Europe/Paris" as never,
      }),
    ).toBe("2026-12-24T10:00:00+01:00[Europe/Paris]");
    expect(await bridge.share.share({ url: "https://example.com/j/1" }))
      .toEqual({
        completed: true,
      });
    expect(() => bridge.ui.openSettings("app")).not.toThrow();
  });

  it("rejects an answer of the wrong shape", async () => {
    const { plugin: p } = plugin(["ui.native.v1"], {
      uiAlert: () => Promise.resolve({ id: 4 }),
      uiActionSheet: () => Promise.resolve({ index: 1 }),
      uiMenu: () => Promise.resolve({ id: null }),
    });
    const bridge = await createNativeBridge({ plugin: p });
    await expect(bridge.ui.alert(alert)).rejects.toThrow();
  });

  it("is unsupported without the capability", async () => {
    const { plugin: p } = plugin([]);
    const bridge = await createNativeBridge({ plugin: p });
    const error = await bridge.ui.alert(alert).catch((e: unknown) => e);
    expect(isBridgeError(error, "unsupported")).toBe(true);
  });
});
