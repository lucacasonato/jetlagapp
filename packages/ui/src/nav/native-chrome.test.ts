import { afterEach, expect, test, vi } from "vitest";
import {
  refreshBackWanted,
  registerBackHandler,
  registerPredictiveTarget,
} from "./back.ts";
import { connectNativeBack, connectNativeTabs } from "./native-chrome.ts";
import type { NativeBackPort, NativeTabsPort } from "./native-chrome.ts";
import type { NavItem } from "./types.ts";

type Listener = (payload: never) => void;

function listeners() {
  const map = new Map<string, Listener>();
  return {
    map,
    add(event: string, callback: Listener) {
      map.set(event, callback);
      return { remove: () => void map.delete(event) };
    },
    emit(event: string, payload: unknown = {}) {
      map.get(event)?.(payload as never);
    },
  };
}

const items: NavItem[] = [
  { id: "map", icon: "nav.map", label: { key: "x.map" } },
  { id: "chat", icon: "nav.chat", label: { key: "x.chat" }, badge: "dot" },
];

function tabsPort(capabilities: string[]) {
  const bus = listeners();
  const calls: unknown[][] = [];
  const port: NativeTabsPort = {
    capabilities: new Set(capabilities),
    nav: {
      setTabs: (tabs) => calls.push(["setTabs", tabs]),
      select: (id) => calls.push(["select", id]),
      setTabBarHidden: (hidden) => calls.push(["hidden", hidden]),
      addListener: (event, callback) => bus.add(event, callback as Listener),
    },
  };
  return { port, bus, calls };
}

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

test("there is no native tab controller without the capability", () => {
  const { port } = tabsPort([]);
  expect(connectNativeTabs(port, { onSelect() {}, onReselect() {} }))
    .toBeNull();
});

test("tabs go to the shell and taps come back to the router", () => {
  const { port, bus, calls } = tabsPort(["nav.v1"]);
  const selected: string[] = [];
  const reselected: string[] = [];
  const controller = connectNativeTabs(port, {
    onSelect: (id) => selected.push(id),
    onReselect: (id) => reselected.push(id),
  })!;
  controller.setItems(items);
  controller.select("chat");
  controller.setHidden(true);
  expect(calls).toEqual([
    ["setTabs", [
      {
        id: "map",
        messageKey: "x.map",
        icon: "nav.map",
        badge: null,
        dot: false,
      },
      {
        id: "chat",
        messageKey: "x.chat",
        icon: "nav.chat",
        badge: null,
        dot: true,
      },
    ]],
    ["select", "chat"],
    ["hidden", true],
  ]);
  bus.emit("tabSelect", { id: "chat" });
  bus.emit("tabReselect", { id: "chat" });
  expect(selected).toEqual(["chat"]);
  expect(reselected).toEqual(["chat"]);
  controller.dispose();
  expect(bus.map.size).toBe(0);
  expect(calls.at(-1)).toEqual(["setTabs", []]);
});

function backPort(capabilities: string[]) {
  const bus = listeners();
  const exit = vi.fn();
  const handled: boolean[] = [];
  const port: NativeBackPort = {
    capabilities: new Set(capabilities),
    nav: {
      exitApp: exit,
      setBackHandled: (value) => void handled.push(value),
      addListener:
        ((event: string, callback: Listener) =>
          bus.add(event, callback)) as NativeBackPort["nav"]["addListener"],
    },
  };
  return { port, bus, exit, handled };
}

test("there are no back events without the capability", () => {
  expect(connectNativeBack(backPort([]).port)).toBeNull();
});

test("a back request goes through the back chain and leaves the app when nobody takes it", () => {
  const { port, bus, exit } = backPort(["nav.back.v1"]);
  cleanups.push(connectNativeBack(port)!);
  bus.emit("back");
  expect(exit).toHaveBeenCalledTimes(1);

  cleanups.push(registerBackHandler(() => "handled"));
  bus.emit("back");
  expect(exit).toHaveBeenCalledTimes(1);
});

test("predictive back drives the top target and commits through the chain", () => {
  const { port, bus, exit } = backPort(["nav.back.v1"]);
  cleanups.push(connectNativeBack(port)!);
  const seen: string[] = [];
  cleanups.push(registerPredictiveTarget({
    progress: (progress, edge) => seen.push(`progress ${progress} ${edge}`),
    commit: () => {
      seen.push("commit");
      return "handled";
    },
    cancel: () => seen.push("cancel"),
  }));
  bus.emit("backProgress", { progress: 0.5, edge: "right" });
  bus.emit("backCancel");
  bus.emit("backProgress", { progress: 1, edge: "left" });
  bus.emit("backCommit");
  expect(seen).toEqual([
    "progress 0.5 right",
    "cancel",
    "progress 1 left",
    "commit",
  ]);
  expect(exit).not.toHaveBeenCalled();
});

test("a committed gesture nobody handled leaves the app", () => {
  const { port, bus, exit } = backPort(["nav.back.v1"]);
  cleanups.push(connectNativeBack(port)!);
  bus.emit("backCommit");
  expect(exit).toHaveBeenCalledTimes(1);
});

test("unsubscribing stops the events", () => {
  const { port, bus } = backPort(["nav.back.v1"]);
  connectNativeBack(port)!();
  expect(bus.map.size).toBe(0);
});

test("the shell is told whether the back chain would take back", () => {
  const { port, handled } = backPort(["nav.back.v1"]);
  const stop = connectNativeBack(port)!;
  expect(handled).toEqual([false]);

  const removeHandler = registerBackHandler(() => "handled");
  expect(handled).toEqual([false, true]);
  // A second handler changes nothing for the shell.
  const removeSecond = registerBackHandler(() => "default");
  removeSecond();
  expect(handled).toEqual([false, true]);
  removeHandler();
  expect(handled).toEqual([false, true, false]);

  stop();
  expect(handled.at(-1)).toBe(false);
});

test("a handler that does not want back does not enable it", () => {
  const { port, handled } = backPort(["nav.back.v1"]);
  cleanups.push(connectNativeBack(port)!);
  let wants = false;
  cleanups.push(registerBackHandler(() => "handled", () => wants));
  expect(handled).toEqual([false]);
  wants = true;
  refreshBackWanted();
  expect(handled).toEqual([false, true]);
  wants = false;
  refreshBackWanted();
  expect(handled).toEqual([false, true, false]);
});
