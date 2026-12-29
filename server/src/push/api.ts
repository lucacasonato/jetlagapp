// What the notification routes of `/v1/me/notifications` need (03 §2.5 P4).
import type { NotificationSettings } from "@jetlag/api";
import type { NotificationSettingsStore } from "./settings.ts";

export interface NotificationApi {
  /** The settings of a user, the defaults if they never saved any. */
  settings(userId: string): NotificationSettings;
  /** Saves the settings. `false` when the user is gone. */
  save(userId: string, settings: NotificationSettings): boolean;
  /** Sends the test notification, and says how many devices got it. */
  test(userId: string): number;
}

export function notificationApi(
  store: NotificationSettingsStore,
  push: { sendTest(userId: string): number },
): NotificationApi {
  return {
    settings: (userId) => store.get(userId),
    save: (userId, settings) => store.put(userId, settings),
    test: (userId) => push.sendTest(userId),
  };
}
