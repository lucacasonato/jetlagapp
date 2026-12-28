import { expect, test, vi } from "vitest";
import {
  presentNativeAlert,
  presentNativeMenu,
  toNativeAlert,
  toNativeMenu,
} from "./native-ui.ts";
import type { NativeAlertModel, NativeMenuModel } from "./native-ui.ts";

const anchor = { x: 10, y: 20, width: 30, height: 40 };

test("a dialog of message references becomes a native alert", () => {
  const alert = toNativeAlert({
    title: { key: "native.leave.title", params: { game: "Paris" } },
    body: { key: "native.leave.body" },
    actions: [
      { label: { key: "native.common.cancel" }, cancel: true },
      { label: { key: "native.leave.confirm" }, variant: "destructive" },
      { label: { key: "native.common.ok" }, variant: "primary" },
    ],
  });
  expect(alert).toEqual({
    titleKey: "native.leave.title",
    messageKey: "native.leave.body",
    args: { game: "Paris" },
    actions: [
      { id: "0", labelKey: "native.common.cancel", style: "cancel" },
      { id: "1", labelKey: "native.leave.confirm", style: "destructive" },
      { id: "2", labelKey: "native.common.ok", style: "default" },
    ],
  });
});

test("a dialog the native alert cannot show stays on the web", () => {
  const ref = { key: "a.b" };
  expect(toNativeAlert({ title: "plain" as never, actions: [{ label: ref }] }))
    .toBeUndefined();
  expect(
    toNativeAlert({ title: ref, actions: [{ label: "plain" as never }] }),
  ).toBeUndefined();
  expect(
    toNativeAlert({ title: ref, actions: [{ label: ref, keepOpen: true }] }),
  ).toBeUndefined();
  expect(
    toNativeAlert({
      title: { key: "a.b", params: { when: { at: 1 } } },
      actions: [{ label: ref }],
    }),
  ).toBeUndefined();
  expect(
    toNativeAlert({
      title: { key: "a.b", params: { n: 1 } },
      body: { key: "a.c", params: { n: 2 } },
      actions: [{ label: ref }],
    }),
  ).toBeUndefined();
});

test("a native alert runs the chosen action", async () => {
  const cancel = vi.fn();
  const leave = vi.fn();
  const shown: NativeAlertModel[] = [];
  const port = {
    capabilities: new Set(["ui.native.v1"]),
    ui: {
      alert: (alert: NativeAlertModel) => {
        shown.push(alert);
        return Promise.resolve("1");
      },
    },
  };
  const spec = {
    title: { key: "a.title" },
    actions: [
      { label: { key: "a.cancel" }, cancel: true, onPress: cancel },
      { label: { key: "a.leave" }, onPress: leave },
    ],
  };
  expect(await presentNativeAlert(port, spec)).toBe(true);
  expect(shown).toHaveLength(1);
  expect(leave).toHaveBeenCalledTimes(1);
  expect(cancel).not.toHaveBeenCalled();
});

test("a destructive choice in a native alert plays the warning", async () => {
  const notify = vi.fn();
  const port = {
    capabilities: new Set(["ui.native.v1"]),
    ui: { alert: vi.fn(() => Promise.resolve("1" as string | null)) },
  };
  const spec = {
    title: { key: "a.title" },
    actions: [
      { label: { key: "a.cancel" }, cancel: true },
      { label: { key: "a.remove" }, variant: "destructive" as const },
    ],
  };
  await presentNativeAlert(port, spec, { notify });
  expect(notify).toHaveBeenCalledWith("warning");
  port.ui.alert.mockResolvedValueOnce("0");
  await presentNativeAlert(port, spec, { notify });
  expect(notify).toHaveBeenCalledTimes(1);
});

test("an alert without the capability is left to the web dialog", async () => {
  const alert = vi.fn();
  const port = { capabilities: new Set<string>(), ui: { alert } };
  expect(
    await presentNativeAlert(port, {
      title: { key: "a.title" },
      actions: [{ label: { key: "a.ok" } }],
    }),
  ).toBe(false);
  expect(alert).not.toHaveBeenCalled();
});

test("a plain menu becomes a native menu", () => {
  const menu = toNativeMenu({
    label: { key: "a.menu" },
    anchor,
    items: [
      { id: "edit", label: { key: "a.edit" } },
      { kind: "divider" },
      {
        kind: "group",
        items: [{
          id: "delete",
          label: { key: "a.delete" },
          destructive: true,
        }],
      },
    ],
  });
  expect(menu).toEqual({
    titleKey: "a.menu",
    args: {},
    anchor,
    items: [
      { id: "edit", labelKey: "a.edit", style: "default" },
      { id: "delete", labelKey: "a.delete", style: "destructive" },
    ],
  });
});

test("menus with icons, checks, disabled items or labelled groups stay on the web", () => {
  const item = { id: "a", label: { key: "a.a" } };
  for (
    const items of [
      [{ ...item, icon: "nav.map" as const }],
      [{ ...item, checked: false }],
      [{ ...item, disabled: true }],
      [{ kind: "group" as const, label: { key: "a.g" }, items: [item] }],
    ]
  ) {
    expect(toNativeMenu({ anchor, items })).toBeUndefined();
  }
});

test("a native menu answers with the chosen id", async () => {
  const shown: NativeMenuModel[] = [];
  const port = {
    capabilities: new Set(["ui.native.v1"]),
    ui: {
      menu: (menu: NativeMenuModel) => {
        shown.push(menu);
        return Promise.resolve("edit");
      },
    },
  };
  const spec = { anchor, items: [{ id: "edit", label: { key: "a.edit" } }] };
  expect(await presentNativeMenu(port, spec)).toEqual({ id: "edit" });
  expect(await presentNativeMenu({ ...port, capabilities: new Set() }, spec))
    .toBe(false);
  expect(shown).toHaveLength(1);
});
