// Notifications as the server and the app agree on them (03 §7): the settings a
// person keeps, the categories they switch, and where each notification of
// 03 §7.2 opens. A push carries a route and ids and nothing else (03 §1.4,
// §7.1), so the route is built here, once, for the server that sends it and
// for the client that schedules a local one.
import { z } from "zod";

// --- Categories (03 §7.4) ----------------------------------------------------

/**
 * The categories a person can not switch off. A missed question, deadline,
 * turn change, curse or pause costs a team the game (03 §7.4), so these are
 * sent whatever the settings say. Every push belongs to a game, which is why
 * "while you're in a live game" needs no check of its own.
 */
export const REQUIRED_CATEGORIES = [
  "turn",
  "questions",
  "deadlines",
  "curses",
  "pause",
] as const;

/** The categories with a switch. */
export const OPTIONAL_CATEGORIES = [
  "game_events",
  "tracker",
  "chat",
  "reactions",
  "lobby",
  "system",
] as const;

export const NOTIFICATION_CATEGORIES = [
  ...REQUIRED_CATEGORIES,
  ...OPTIONAL_CATEGORIES,
] as const;

export type RequiredCategory = (typeof REQUIRED_CATEGORIES)[number];
export type OptionalCategory = (typeof OPTIONAL_CATEGORIES)[number];
export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];

export function isRequiredCategory(
  category: NotificationCategory,
): category is RequiredCategory {
  return (REQUIRED_CATEGORIES as readonly string[]).includes(category);
}

// --- Settings ----------------------------------------------------------------

/** A wall-clock time, `HH:MM` on a 24 hour clock. */
export const zClockTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

export const zQuietHours = z.object({
  enabled: z.boolean(),
  /** The quiet time starts here. It may be later than `to`: it wraps midnight. */
  from: zClockTime,
  to: zClockTime,
  /** The IANA zone the two times are in: the one of the device that saved them. */
  timeZone: z.string().min(1).max(64),
}).strict();
export type QuietHours = z.infer<typeof zQuietHours>;

const zSwitches = z.object({
  game_events: z.boolean(),
  tracker: z.boolean(),
  chat: z.boolean(),
  reactions: z.boolean(),
  lobby: z.boolean(),
  system: z.boolean(),
}).strict();

/** Rooms and games whose chat the person muted. */
export const MUTED_GAMES_MAX = 100;

/**
 * What a person asked of their notifications (03 §2.5 P4, §7.4). The server
 * reads it for every push it sends.
 */
export const zNotificationSettings = z.object({
  /** Off: only the required categories are sent. */
  master: z.boolean(),
  categories: zSwitches,
  /**
   * Between `from` and `to` nothing is sent apart from the required
   * categories, unless a game day is in progress for the game it is about.
   */
  quietHours: zQuietHours,
  /** The lock screen shows "Check your game" and nothing more (05 §7.3). */
  hideDetails: z.boolean(),
  /** Games whose chat is muted (03 §7.4). */
  mutedChats: z.array(z.string().min(1).max(64)).max(MUTED_GAMES_MAX),
}).strict();
export type NotificationSettings = z.infer<typeof zNotificationSettings>;

export const DEFAULT_QUIET_HOURS: QuietHours = {
  enabled: false,
  from: "22:00",
  to: "08:00",
  timeZone: "UTC",
};

/** What a person who never opened the settings has. Reactions start off (N35). */
export const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = {
  master: true,
  categories: {
    game_events: true,
    tracker: true,
    chat: true,
    reactions: false,
    lobby: true,
    system: true,
  },
  quietHours: DEFAULT_QUIET_HOURS,
  hideDetails: false,
  mutedChats: [],
};

/** Answer of the test notification: how many devices it went to. */
export const zNotificationTest = z.object({ devices: z.number().int().min(0) });
export type NotificationTest = z.infer<typeof zNotificationTest>;

/** Minutes after midnight of an `HH:MM`. */
function minutesOf(time: string): number {
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
}

/** Whether `minute` (of the day) is within the quiet time. `from == to` is empty. */
export function withinQuietHours(
  quiet: Pick<QuietHours, "from" | "to">,
  minute: number,
): boolean {
  const from = minutesOf(quiet.from);
  const to = minutesOf(quiet.to);
  if (from === to) return false;
  return from < to
    ? minute >= from && minute < to
    : minute >= from || minute < to;
}

/** What decides whether a push is sent to a person (03 §7.4). */
export interface DeliveryQuery {
  category: NotificationCategory;
  /** The game it is about. `null` for a push outside a game. */
  gameId: string | null;
  /** A game day is in progress in that game. */
  gameDayActive: boolean;
  /** The wall time of the person's quiet-hours zone, as minutes after midnight. */
  minuteOfDay: number;
}

/**
 * Whether the settings let a push through. The required categories always
 * pass. The others need the master switch, their own switch (and the game's
 * chat not muted), and they wait for the end of the quiet hours unless a game
 * day is on.
 */
export function allowsNotification(
  settings: NotificationSettings,
  query: DeliveryQuery,
): boolean {
  const { category } = query;
  if (isRequiredCategory(category)) return true;
  if (!settings.master || !settings.categories[category]) return false;
  if (
    (category === "chat" || category === "reactions") &&
    query.gameId !== null && settings.mutedChats.includes(query.gameId)
  ) return false;
  if (
    settings.quietHours.enabled && !query.gameDayActive &&
    withinQuietHours(settings.quietHours, query.minuteOfDay)
  ) return false;
  return true;
}

// --- Routes (03 §1.4, §7.2) --------------------------------------------------

/** The ids a notification's route is built from. */
export interface NotificationIds {
  gameId?: string | undefined;
  questionId?: string | undefined;
  curseId?: string | undefined;
  drawId?: string | undefined;
  runId?: string | undefined;
  /** The chat channel. Without one the feed opens on its own. */
  channel?: "everyone" | "seekers" | "team" | undefined;
}

/**
 * Where a notification opens. Each target is a screen of 03 §1.4. `question`,
 * `curse`, `draw` and `run` need an id: without it they open the screen that
 * lists them, so a payload that lacks one still lands somewhere sensible.
 */
export type NotificationTarget =
  | "games"
  | "lobby"
  | "map"
  | "feed"
  | "questions"
  | "question"
  | "curse"
  | "hand"
  | "draw"
  | "nextRun"
  | "score"
  | "run"
  | "outbox"
  | "admin";

const segment = (value: string) => encodeURIComponent(value);

/**
 * The in-app path of a target. Opened from a push the question, curse and run
 * pages carry no `?from=`: the push names no origin tab, so the third tab
 * (questions) or the page's own tab stays selected (`screens.ts`).
 */
export function targetPath(
  target: NotificationTarget,
  ids: NotificationIds,
): string {
  const { gameId } = ids;
  if (target === "admin") return "/profile/admin";
  if (gameId === undefined || gameId === "") return "/";
  const game = `/games/${segment(gameId)}`;
  switch (target) {
    case "games":
      return "/";
    case "lobby":
      return `/rooms/${segment(gameId)}`;
    case "map":
      return game;
    case "feed":
      return ids.channel === undefined
        ? `${game}/feed`
        : `${game}/feed/${segment(ids.channel)}`;
    case "questions":
      return `${game}/questions`;
    case "question":
      return ids.questionId === undefined
        ? `${game}/questions`
        : `${game}/questions/${segment(ids.questionId)}`;
    case "curse":
      return ids.curseId === undefined
        ? game
        : `${game}/curses/${segment(ids.curseId)}`;
    case "hand":
      return `${game}/hand`;
    case "draw":
      return ids.drawId === undefined
        ? `${game}/hand`
        : `${game}/draw/${segment(ids.drawId)}`;
    case "nextRun":
      return `${game}/next-run`;
    case "score":
      return `${game}/score`;
    case "run":
      return ids.runId === undefined
        ? `${game}/score`
        : `${game}/runs/${segment(ids.runId)}`;
    case "outbox":
      return `${game}/outbox`;
  }
}

export interface NotificationType {
  /** The row of 03 §7.2 (`N7`, `N9a`). Variants of a row share it. */
  readonly n: string;
  /** The catalog key prefix of 03 §7.2, `notif.<id>`. */
  readonly key: string;
  readonly category: NotificationCategory;
  readonly target: NotificationTarget;
}

function type(
  n: string,
  id: string,
  category: NotificationCategory,
  target: NotificationTarget,
): readonly [string, NotificationType] {
  return [id, { n, key: `notif.${id}`, category, target }];
}

/**
 * Every notification of 03 §7.2, by the id after `notif.` in its message key.
 * A row with several keys (N15, N27, N35) has one entry per key. Local
 * notifications (N9a, N9b, N11, N39) are here too: they open the same screens.
 */
export const NOTIFICATION_TYPES = Object.fromEntries([
  type("N1", "gameStarting", "game_events", "map"),
  type("N2", "yourTurnToHide", "turn", "map"),
  type("N3", "runStartedSeekers", "game_events", "map"),
  type("N4", "hidingPeriodEnding", "deadlines", "map"),
  type("N5", "confirmStation", "deadlines", "map"),
  type("N6", "seekingStarted", "turn", "questions"),
  type("N7", "questionAsked", "questions", "question"),
  type("N8", "answerDeadlineWarning", "deadlines", "question"),
  type("N9", "answerOverdue", "deadlines", "question"),
  type("N9a", "answerNotDelivered", "deadlines", "outbox"),
  type("N9b", "answerDelivered", "questions", "question"),
  type("N10", "answerReceived", "questions", "question"),
  type("N11", "thermometerReached", "questions", "question"),
  type("N12", "drawWaiting", "questions", "draw"),
  type("N13", "curseCast", "curses", "curse"),
  type("N14", "curseTimerEnded", "curses", "curse"),
  type("N15", "curseEvidence", "curses", "curse"),
  type("N15", "curseCleared", "curses", "curse"),
  type("N16", "curseAutoCleared", "curses", "curse"),
  type("N16", "curseDisputed", "curses", "curse"),
  type("N17", "hangmanGuess", "curses", "curse"),
  type("N18", "movePlayed", "turn", "map"),
  type("N19", "moveEnding", "deadlines", "map"),
  type("N20", "timeTrapPlaced", "game_events", "map"),
  type("N20", "timeTrapTriggered", "game_events", "map"),
  type("N21", "penaltyAwarded", "game_events", "feed"),
  type("N22", "endGameStarted", "turn", "map"),
  type("N23", "endGameBegun", "game_events", "map"),
  type("N24", "foundConfirm", "turn", "map"),
  type("N25", "runEnded", "game_events", "run"),
  type("N26", "planningEnding", "turn", "nextRun"),
  type("N27", "gamePaused", "pause", "map"),
  type("N27", "gameResumed", "pause", "map"),
  type("N27", "gameForceResumed", "pause", "map"),
  type("N28", "resumeRequested", "pause", "map"),
  type("N29", "gameDayEnding", "game_events", "map"),
  type("N30", "gameDayEnded", "game_events", "map"),
  type("N31", "gameDayStarting", "game_events", "map"),
  type("N32", "hardOutApproaching", "game_events", "map"),
  type("N33", "gameOver", "game_events", "score"),
  type("N34", "trackerStale", "tracker", "map"),
  type("N35", "chatMessage", "chat", "feed"),
  type("N35", "chatMention", "chat", "feed"),
  type("N35", "chatReaction", "reactions", "feed"),
  type("N36", "playerJoined", "lobby", "lobby"),
  type("N37", "maintenance", "system", "games"),
  type("N38", "offlineMapNotReady", "lobby", "lobby"),
  type("N39", "queuedRejected", "system", "outbox"),
]) as Readonly<Record<string, NotificationType>>;

export type NotificationTypeId = string;

/** The type behind an id, or `undefined` when 03 §7.2 has no such row. */
export function notificationType(id: string): NotificationType | undefined {
  return Object.hasOwn(NOTIFICATION_TYPES, id)
    ? NOTIFICATION_TYPES[id]
    : undefined;
}

/** The path a notification of this type opens, built from its ids. */
export function notificationRoute(
  id: string,
  ids: NotificationIds,
): string {
  const found = notificationType(id);
  return found === undefined ? "/" : targetPath(found.target, ids);
}
