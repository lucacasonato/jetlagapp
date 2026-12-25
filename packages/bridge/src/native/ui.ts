// `bridge.ui` and `bridge.share` for the native bridge (05 §1.4, §1.7): system
// alerts, action sheets, menus, the date and time picker, the settings screens
// and the share sheet. The shell renders their text from message keys.
import { z } from "zod";
import type { BridgeModule } from "../assemble.ts";
import type { Capability } from "../protocol.ts";
import { ShareResult } from "../schemas.ts";
import type {
  ActionSheetOptions,
  MenuOptions,
  NativeAlert,
  PickDateTimeOptions,
  SettingsKind,
  SharePayload,
} from "../schemas.ts";
import { ZonedDateTimeString } from "../time.ts";
import { call, callVoid } from "./plugin.ts";

/** What the shell's plugin offers for system UI. Absent methods are not compiled in. */
export interface NativeUiPlugin {
  uiAlert?(options: { alert: NativeAlert }): Promise<unknown>;
  uiActionSheet?(options: { options: ActionSheetOptions }): Promise<unknown>;
  uiMenu?(options: { options: MenuOptions }): Promise<unknown>;
  uiPickDateTime?(options: { options: PickDateTimeOptions }): Promise<unknown>;
  uiOpenSettings?(options: { kind: SettingsKind }): Promise<void>;
  shareShare?(options: { payload: SharePayload }): Promise<unknown>;
}

const ActionId = z.object({ id: z.string().nullable() });
const ActionIndex = z.object({ index: z.number().int().nullable() });
const PickedValue = z.object({ value: ZonedDateTimeString.nullable() });

export function createNativeUiModule(
  plugin: NativeUiPlugin,
  advertised: ReadonlySet<string>,
): BridgeModule {
  const ui: NonNullable<BridgeModule["groups"]["ui"]> = {};
  const capabilities: Capability[] = [];
  if (
    advertised.has("ui.native.v1") && typeof plugin.uiAlert === "function" &&
    typeof plugin.uiActionSheet === "function" &&
    typeof plugin.uiMenu === "function"
  ) {
    ui.alert = async (alert) =>
      (await call(() => plugin.uiAlert!({ alert }), ActionId)).id;
    ui.actionSheet = async (options) =>
      (await call(() => plugin.uiActionSheet!({ options }), ActionIndex))
        .index;
    ui.menu = async (options) =>
      (await call(() => plugin.uiMenu!({ options }), ActionId)).id;
    capabilities.push("ui.native.v1");
  }
  if (
    advertised.has("ui.dateTimePicker.v1") &&
    typeof plugin.uiPickDateTime === "function"
  ) {
    ui.pickDateTime = async (options) =>
      (await call(() => plugin.uiPickDateTime!({ options }), PickedValue))
        .value;
    capabilities.push("ui.dateTimePicker.v1");
  }
  if (
    advertised.has("ui.openSettings.v1") &&
    typeof plugin.uiOpenSettings === "function"
  ) {
    ui.openSettings = (kind) => {
      void callVoid(() => plugin.uiOpenSettings!({ kind })).catch(() => {});
    };
    capabilities.push("ui.openSettings.v1");
  }

  const share: NonNullable<BridgeModule["groups"]["share"]> = {};
  if (advertised.has("share.v1") && typeof plugin.shareShare === "function") {
    share.share = (payload) =>
      call(() => plugin.shareShare!({ payload }), ShareResult);
    capabilities.push("share.v1");
  }
  return { capabilities, groups: { ui, share }, events: {} };
}
