import { describe, expect, test } from "vitest";
import {
  allowsNotification,
  DEFAULT_NOTIFICATION_SETTINGS,
  isRequiredCategory,
  NOTIFICATION_CATEGORIES,
  NOTIFICATION_TYPES,
  type NotificationIds,
  notificationRoute,
  type NotificationSettings,
  OPTIONAL_CATEGORIES,
  REQUIRED_CATEGORIES,
  targetPath,
  withinQuietHours,
  zNotificationSettings,
} from "./notifications.ts";

const IDS: Required<NotificationIds> = {
  gameId: "g1",
  questionId: "q1",
  curseId: "c1",
  drawId: "d1",
  runId: "r1",
  channel: "seekers",
};

describe("the routing table", () => {
  // The table is checked against 03 §7.2 in `apps/web` (`notification-taps.test.ts`).
  test("gives every notification a path of the app", () => {
    expect(Object.keys(NOTIFICATION_TYPES)).toHaveLength(48);
    for (const id of Object.keys(NOTIFICATION_TYPES)) {
      const route = notificationRoute(id, IDS);
      expect(route, id).toMatch(/^\/($|[^/])/);
      expect(route.startsWith("//"), id).toBe(false);
    }
  });

  test("keeps the row number and the key of each type", () => {
    for (const [id, found] of Object.entries(NOTIFICATION_TYPES)) {
      expect(found.key).toBe(`notif.${id}`);
      expect(found.n).toMatch(/^N\d+[a-z]?$/);
      expect(NOTIFICATION_CATEGORIES).toContain(found.category);
    }
  });

  test("opens the screens of 03 §1.4", () => {
    const route = (id: string) => notificationRoute(id, IDS);
    expect(route("gameStarting")).toBe("/games/g1");
    expect(route("questionAsked")).toBe("/games/g1/questions/q1");
    expect(route("answerDeadlineWarning")).toBe("/games/g1/questions/q1");
    expect(route("answerOverdue")).toBe("/games/g1/questions/q1");
    expect(route("answerReceived")).toBe("/games/g1/questions/q1");
    expect(route("curseCast")).toBe("/games/g1/curses/c1");
    expect(route("hangmanGuess")).toBe("/games/g1/curses/c1");
    expect(route("drawWaiting")).toBe("/games/g1/draw/d1");
    expect(route("runEnded")).toBe("/games/g1/runs/r1");
    expect(route("gameOver")).toBe("/games/g1/score");
    expect(route("chatMessage")).toBe("/games/g1/feed/seekers");
    expect(route("answerNotDelivered")).toBe("/games/g1/outbox");
    expect(route("queuedRejected")).toBe("/games/g1/outbox");
    expect(route("playerJoined")).toBe("/rooms/g1");
    expect(route("offlineMapNotReady")).toBe("/rooms/g1");
    expect(route("maintenance")).toBe("/");
    expect(route("planningEnding")).toBe("/games/g1/next-run");
  });

  test("names no origin tab: the page picks its own (03 §1.4)", () => {
    for (const id of Object.keys(NOTIFICATION_TYPES)) {
      expect(notificationRoute(id, IDS), id).not.toContain("from=");
    }
  });

  test("falls back to the screen that lists what the id would open", () => {
    const game = { gameId: "g1" };
    expect(targetPath("question", game)).toBe("/games/g1/questions");
    expect(targetPath("curse", game)).toBe("/games/g1");
    expect(targetPath("draw", game)).toBe("/games/g1/hand");
    expect(targetPath("run", game)).toBe("/games/g1/score");
    expect(targetPath("feed", game)).toBe("/games/g1/feed");
    // Without a game there is only the start.
    expect(targetPath("map", {})).toBe("/");
    expect(notificationRoute("questionAsked", {})).toBe("/");
    expect(notificationRoute("nothingLikeThis", game)).toBe("/");
  });

  test("encodes ids so a payload can't leave its path", () => {
    expect(targetPath("question", { gameId: "a/b", questionId: "../x?y" }))
      .toBe("/games/a%2Fb/questions/..%2Fx%3Fy");
  });
});

describe("the categories", () => {
  test("the required ones are the game-critical ones of 03 §7.4", () => {
    expect([...REQUIRED_CATEGORIES].sort()).toEqual(
      ["curses", "deadlines", "pause", "questions", "turn"],
    );
    for (const category of REQUIRED_CATEGORIES) {
      expect(isRequiredCategory(category)).toBe(true);
    }
    for (const category of OPTIONAL_CATEGORIES) {
      expect(isRequiredCategory(category)).toBe(false);
    }
  });

  test("every category has a notification, and the settings switch the optional ones", () => {
    const used = new Set(
      Object.values(NOTIFICATION_TYPES).map((t) => t.category),
    );
    for (const category of NOTIFICATION_CATEGORIES) {
      expect(used.has(category), category).toBe(true);
    }
    expect(Object.keys(DEFAULT_NOTIFICATION_SETTINGS.categories).sort())
      .toEqual([...OPTIONAL_CATEGORIES].sort());
  });

  test("a required category can't be written into the settings", () => {
    const settings = {
      ...DEFAULT_NOTIFICATION_SETTINGS,
      categories: {
        ...DEFAULT_NOTIFICATION_SETTINGS.categories,
        curses: false,
      },
    };
    expect(zNotificationSettings.safeParse(settings).success).toBe(false);
    expect(
      zNotificationSettings.safeParse(DEFAULT_NOTIFICATION_SETTINGS).success,
    ).toBe(true);
  });
});

describe("what the settings allow", () => {
  const ten = 10 * 60;
  const base = { gameId: "g1", gameDayActive: false, minuteOfDay: ten };
  const settings = (
    over: Partial<NotificationSettings>,
  ): NotificationSettings => ({
    ...DEFAULT_NOTIFICATION_SETTINGS,
    ...over,
  });

  test("the defaults let everything but reactions through", () => {
    for (const category of NOTIFICATION_CATEGORIES) {
      expect(
        allowsNotification(DEFAULT_NOTIFICATION_SETTINGS, {
          ...base,
          category,
        }),
        category,
      ).toBe(category !== "reactions");
    }
  });

  test("the master switch and the category switches", () => {
    const off = settings({ master: false });
    expect(allowsNotification(off, { ...base, category: "chat" })).toBe(false);
    expect(allowsNotification(off, { ...base, category: "questions" })).toBe(
      true,
    );
    const noChat = settings({
      categories: { ...DEFAULT_NOTIFICATION_SETTINGS.categories, chat: false },
    });
    expect(allowsNotification(noChat, { ...base, category: "chat" })).toBe(
      false,
    );
    expect(allowsNotification(noChat, { ...base, category: "lobby" })).toBe(
      true,
    );
  });

  test("quiet hours wrap midnight and give way to a game day", () => {
    const quiet = settings({
      quietHours: {
        enabled: true,
        from: "22:00",
        to: "08:00",
        timeZone: "UTC",
      },
    });
    const at = (hour: number, over: Partial<typeof base> = {}) => ({
      ...base,
      ...over,
      category: "game_events" as const,
      minuteOfDay: hour * 60,
    });
    expect(allowsNotification(quiet, at(23))).toBe(false);
    expect(allowsNotification(quiet, at(3))).toBe(false);
    expect(allowsNotification(quiet, at(8))).toBe(true);
    expect(allowsNotification(quiet, at(12))).toBe(true);
    expect(allowsNotification(quiet, at(23, { gameDayActive: true }))).toBe(
      true,
    );
    expect(
      allowsNotification(quiet, { ...at(23), category: "deadlines" }),
    ).toBe(true);
    expect(
      allowsNotification(
        settings({ quietHours: { ...quiet.quietHours, enabled: false } }),
        at(23),
      ),
    ).toBe(true);
  });

  test("a muted game's chat and reactions stay quiet", () => {
    const muted = settings({
      mutedChats: ["g1"],
      categories: {
        ...DEFAULT_NOTIFICATION_SETTINGS.categories,
        reactions: true,
      },
    });
    expect(allowsNotification(muted, { ...base, category: "chat" })).toBe(
      false,
    );
    expect(allowsNotification(muted, { ...base, category: "reactions" })).toBe(
      false,
    );
    expect(
      allowsNotification(muted, { ...base, gameId: "g2", category: "chat" }),
    )
      .toBe(true);
    expect(allowsNotification(muted, { ...base, category: "game_events" }))
      .toBe(true);
  });

  test("withinQuietHours: an empty range is never quiet", () => {
    expect(withinQuietHours({ from: "08:00", to: "08:00" }, 8 * 60)).toBe(
      false,
    );
    expect(withinQuietHours({ from: "01:00", to: "02:00" }, 90)).toBe(true);
    expect(withinQuietHours({ from: "01:00", to: "02:00" }, 120)).toBe(false);
  });
});
