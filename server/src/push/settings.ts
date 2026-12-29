// What a person asked of their notifications, and what that means for one push
// (03 §7.4). The settings are a JSON column of `users` (migration 0022). The
// push service asks `deliverable` before it writes an outbox row, so a
// category that is switched off is never sent, never queued and never retried.
import type { DatabaseSync } from "node:sqlite";
import {
  allowsNotification,
  DEFAULT_NOTIFICATION_SETTINGS,
  type NotificationCategory,
  type NotificationIds,
  notificationRoute,
  type NotificationSettings,
  notificationType,
  targetPath,
  zNotificationSettings,
} from "@jetlag/api";
import type { PushId } from "./messages.ts";
import { PUSH_TYPES } from "./messages.ts";

/** Reads and writes the settings of users in `main.db`. */
export class NotificationSettingsStore {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  /**
   * The settings of a user: the defaults for a user who never saved any, and
   * for a row that no longer parses (a change of the schema must not silence
   * a person's game).
   */
  get(userId: string): NotificationSettings {
    const row = this.#db.prepare(
      "SELECT notification_settings FROM users WHERE id = ?",
    ).get(userId) as { notification_settings: string | null } | undefined;
    if (row?.notification_settings == null) {
      return DEFAULT_NOTIFICATION_SETTINGS;
    }
    try {
      const parsed = zNotificationSettings.safeParse(
        JSON.parse(row.notification_settings),
      );
      return parsed.success ? parsed.data : DEFAULT_NOTIFICATION_SETTINGS;
    } catch {
      return DEFAULT_NOTIFICATION_SETTINGS;
    }
  }

  /** Saves the settings of a user. `false` when there is no such user. */
  put(userId: string, settings: NotificationSettings): boolean {
    const result = this.#db.prepare(
      "UPDATE users SET notification_settings = ? WHERE id = ? AND deleted_at IS NULL",
    ).run(JSON.stringify(settings), userId);
    return Number(result.changes) > 0;
  }
}

/** Where a push opens and which category it belongs to. */
export interface PushRouting {
  category: NotificationCategory;
  /** The in-app path. It carries ids only (03 §7.1). */
  route: string;
}

/**
 * The routing of a push. The ids come from the game and the event; a push that
 * has none for its screen opens the screen that lists them.
 */
export function pushRouting(
  id: PushId,
  ids: NotificationIds,
): PushRouting {
  const type = PUSH_TYPES[id];
  switch (type) {
    case "generic":
      // The fallback text still belongs to a game when it has one.
      return { category: "game_events", route: targetPath("map", ids) };
    case "operator":
      return { category: "system", route: targetPath("admin", ids) };
    case "test":
      return { category: "system", route: "/profile/notifications" };
  }
  const found = notificationType(type);
  if (found === undefined) {
    throw new Error(`Push ${id} stands for ${type}, which 03 §7.2 lacks`);
  }
  return { category: found.category, route: notificationRoute(type, ids) };
}

/** The minutes after midnight of `now` in `timeZone`, UTC for a zone that does not exist. */
export function minuteOfDay(now: Temporal.Instant, timeZone: string): number {
  let zoned: Temporal.ZonedDateTime;
  try {
    zoned = now.toZonedDateTimeISO(timeZone);
  } catch {
    zoned = now.toZonedDateTimeISO("UTC");
  }
  return zoned.hour * 60 + zoned.minute;
}

/** Whether the settings let this push reach the person (03 §7.4). */
export function deliverable(
  settings: NotificationSettings,
  input: {
    category: NotificationCategory;
    gameId: string | null;
    gameDayActive: boolean;
    now: Temporal.Instant;
  },
): boolean {
  return allowsNotification(settings, {
    category: input.category,
    gameId: input.gameId,
    gameDayActive: input.gameDayActive,
    minuteOfDay: minuteOfDay(input.now, settings.quietHours.timeZone),
  });
}
