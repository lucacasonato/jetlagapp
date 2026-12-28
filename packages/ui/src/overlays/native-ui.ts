// Native alerts and menus (04 §3.5, 05 §1.4). The shells draw `UIAlertController`,
// `UIMenu` and Material dialogs from message keys. These functions turn the
// data a `Dialog` or `Menu` takes into the bridge's form and run what the user
// chose. They return `false` when the native version cannot show it, so the
// caller opens the web `Dialog` or `Menu`:
//
//   if (!(await presentNativeAlert(bridge, spec))) open = true;
//
// `ui` does not depend on the bridge package: the real bridge fits the ports.

import type { Haptics } from "../context/haptics.ts";
import { isMsgRef } from "../msg.ts";
import type { TextContent } from "../msg.ts";
import type { DialogAction } from "./dialog.ts";
import type { MenuEntry } from "./menu.ts";

type MessageArgs = Record<string, string | number | boolean>;

interface NativeActionModel {
  readonly id: string;
  readonly labelKey: string;
  readonly args?: MessageArgs;
  readonly style: "default" | "cancel" | "destructive";
}

export interface NativeAlertModel {
  readonly titleKey: string;
  readonly messageKey?: string;
  readonly args: MessageArgs;
  readonly actions: NativeActionModel[];
}

export interface NativeMenuModel {
  readonly titleKey?: string;
  readonly args: MessageArgs;
  readonly items: NativeActionModel[];
  readonly anchor: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
}

/** What alerts need from `bridge`. */
export interface NativeAlertPort {
  readonly capabilities: ReadonlySet<string>;
  readonly ui: { alert(alert: NativeAlertModel): Promise<string | null> };
}

/** What menus need from `bridge`. */
export interface NativeMenuPort {
  readonly capabilities: ReadonlySet<string>;
  readonly ui: { menu(menu: NativeMenuModel): Promise<string | null> };
}

/** Message arguments the bridge can carry. `undefined` when one cannot. */
function argsOf(params: Readonly<Record<string, unknown>> | undefined) {
  const args: MessageArgs = {};
  for (const [name, value] of Object.entries(params ?? {})) {
    if (
      typeof value !== "string" && typeof value !== "number" &&
      typeof value !== "boolean"
    ) return undefined;
    args[name] = value;
  }
  return args;
}

/**
 * The key and arguments of a text, or `undefined` when native code cannot
 * show it: resolved text and user text have no catalog entry.
 */
function reference(text: TextContent) {
  if (!isMsgRef(text)) return undefined;
  const args = argsOf(text.params);
  return args === undefined ? undefined : { key: text.key, args };
}

/**
 * Merges the arguments of several texts. Native messages name their
 * arguments, so two texts may share a name only when the values are equal.
 */
function mergeArgs(parts: readonly MessageArgs[]): MessageArgs | undefined {
  const merged: MessageArgs = {};
  for (const part of parts) {
    for (const [name, value] of Object.entries(part)) {
      if (name in merged && merged[name] !== value) return undefined;
      merged[name] = value;
    }
  }
  return merged;
}

export interface AlertSpec {
  readonly title: TextContent;
  readonly body?: TextContent | undefined;
  readonly actions: readonly DialogAction[];
}

/** The bridge form of a dialog, or `undefined` when it has no native form. */
export function toNativeAlert(spec: AlertSpec): NativeAlertModel | undefined {
  const title = reference(spec.title);
  const body = spec.body === undefined ? undefined : reference(spec.body);
  if (title === undefined || (spec.body !== undefined && body === undefined)) {
    return undefined;
  }
  const actions: NativeActionModel[] = [];
  for (const [index, action] of spec.actions.entries()) {
    const label = reference(action.label);
    if (label === undefined || action.keepOpen || action.disabled) {
      return undefined;
    }
    actions.push({
      id: String(index),
      labelKey: label.key,
      ...(Object.keys(label.args).length > 0 ? { args: label.args } : {}),
      style: action.cancel
        ? "cancel"
        : action.variant === "destructive"
        ? "destructive"
        : "default",
    });
  }
  const args = mergeArgs([title.args, ...(body ? [body.args] : [])]);
  if (args === undefined || actions.length === 0) return undefined;
  return {
    titleKey: title.key,
    ...(body ? { messageKey: body.key } : {}),
    args,
    actions,
  };
}

/**
 * Shows a dialog as a native alert and runs the action the user chose.
 * Resolves `true` when it was shown natively (whatever was chosen) and
 * `false` when the caller has to show the web dialog.
 */
export async function presentNativeAlert(
  port: NativeAlertPort,
  spec: AlertSpec,
  /** Plays the warning when a destructive action is chosen. */
  haptics?: Pick<Haptics, "notify">,
): Promise<boolean> {
  if (!port.capabilities.has("ui.native.v1")) return false;
  const alert = toNativeAlert(spec);
  if (alert === undefined) return false;
  const chosen = await port.ui.alert(alert);
  const action = spec.actions[Number(chosen)];
  if (chosen !== null && action) {
    if (action.variant === "destructive") haptics?.notify("warning");
    action.onPress?.();
  }
  return true;
}

export interface MenuSpec {
  readonly label?: TextContent | undefined;
  readonly items: readonly MenuEntry[];
  /** The control the menu opens from, in CSS pixels (`getBoundingClientRect()`). */
  readonly anchor: NativeMenuModel["anchor"];
}

/**
 * The bridge form of a menu, or `undefined` when it has no native form. The
 * native menu is a flat list of text items: icons, checked items, disabled
 * items and labelled groups need the web `Menu`.
 */
export function toNativeMenu(spec: MenuSpec): NativeMenuModel | undefined {
  const title = spec.label === undefined ? undefined : reference(spec.label);
  if (spec.label !== undefined && title === undefined) return undefined;
  const items: NativeActionModel[] = [];
  const parts: MessageArgs[] = title ? [title.args] : [];
  for (const entry of spec.items) {
    if (entry.kind === "divider") continue;
    const flat = entry.kind === "group"
      ? entry.label === undefined ? entry.items : undefined
      : [entry];
    if (flat === undefined) return undefined;
    for (const item of flat) {
      const label = reference(item.label);
      if (
        label === undefined || item.checked !== undefined || item.disabled ||
        item.icon !== undefined
      ) return undefined;
      parts.push(label.args);
      items.push({
        id: item.id,
        labelKey: label.key,
        ...(Object.keys(label.args).length > 0 ? { args: label.args } : {}),
        style: item.destructive ? "destructive" : "default",
      });
    }
  }
  const args = mergeArgs(parts);
  if (args === undefined || items.length === 0) return undefined;
  return {
    ...(title ? { titleKey: title.key } : {}),
    args,
    items,
    anchor: spec.anchor,
  };
}

/**
 * Shows a menu natively. Resolves `false` when the caller has to open the web
 * `Menu`, else the id of the chosen item (`null` when it was dismissed).
 */
export async function presentNativeMenu(
  port: NativeMenuPort,
  spec: MenuSpec,
): Promise<false | { readonly id: string | null }> {
  if (!port.capabilities.has("ui.native.v1")) return false;
  const menu = toNativeMenu(spec);
  if (menu === undefined) return false;
  return { id: await port.ui.menu(menu) };
}
