// What the native push plugin (`JetlagPush`, Swift and Kotlin) exposes to
// JavaScript (05 §1.7, §7). Payloads are the bridge schemas; the shells decode
// them with the generated types. Tests use fakes.
import type { LocalNotification, NotifPermission } from "@jetlag/bridge";

/** Name the shells register the plugin under. */
export const PUSH_PLUGIN_NAME = "JetlagPush";

export type PushPortEvent = "tap" | "received" | "tokenRefresh";

export interface PushPort {
  /**
   * Asks for notification permission when it hasn't been asked, then
   * registers with APNs or FCM. Resolves with the raw `PushRegistration`.
   */
  register(): Promise<unknown>;
  permissionStatus(): Promise<NotifPermission>;
  scheduleLocal(options: { notifications: LocalNotification[] }): Promise<void>;
  cancelLocal(options: { ids: string[] }): Promise<void>;
  /**
   * A tap that launched the app is kept by the plugin until a listener is
   * added, so a cold start doesn't lose it.
   */
  addListener(
    event: PushPortEvent,
    callback: (payload: unknown) => void,
  ): Promise<{ remove(): Promise<void> }>;
}
