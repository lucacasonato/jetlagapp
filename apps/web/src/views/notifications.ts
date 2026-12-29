// What the notification settings view takes (V2-17). The controller makes it
// from the settings model (`lib/controllers/notification-settings.ts`) and what
// the system says about notifications.

/** What the system says about notifications on this device. */
export type NotificationPermission = "granted" | "denied" | "notAsked";

/** The line under the test button. */
export type TestLine =
  | { readonly kind: "sent"; readonly devices: number }
  | { readonly kind: "failed" };
