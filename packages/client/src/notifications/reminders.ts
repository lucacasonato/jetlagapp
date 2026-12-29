// Local deadline reminders (05 §7.2 step 3, 03 §7.1.6, V2-13). The device
// schedules them from game state when a deadline becomes known, so a device
// without signal still warns its player. The server sends the same reminders
// as pushes with the same collapse id; whichever arrives later replaces the
// earlier one.
//
// Times here are device-clock instants. Callers turn server deadlines into
// them with the server offset (05 §2.6.6).
import type {
  InstantString,
  JetlagBridge,
  LocalNotification,
} from "@jetlag/bridge";
import { notificationRoute } from "@jetlag/api";
import type { KeyValueStorage } from "../live-update/state.ts";

const TWO_MINUTES_KEY = "native.reminder.answer.twoMinutes";
const THIRTY_SECONDS_KEY = "native.reminder.answer.thirtySeconds";
const OVERDUE_KEY = "native.reminder.answer.overdue";
const STILL_OVERDUE_KEY = "native.reminder.answer.stillOverdue";

// Seconds, not Temporal values: this module loads before the polyfill may be
// installed, so nothing here touches `Temporal` at load time.

/** Overdue reminders repeat this often (V2-13). */
export const OVERDUE_INTERVAL_SECONDS = 120;
/**
 * How long past the deadline reminders are scheduled ahead. iOS keeps at most
 * 64 pending local notifications, and the app re-syncs whenever it runs.
 */
export const OVERDUE_HORIZON_SECONDS = 30 * 60;

/** A pending answer: the deadline the hider team has to meet. */
export interface AnswerDeadline {
  gameId: string;
  /** The server's collapse subject for this deadline. Unique within the game. */
  subject: string;
  deadline: Temporal.Instant;
  /** The question as the player knows it ("Radar 1 km"), already rendered. */
  question: string;
  /** The question a tap on a reminder opens. Without it the questions tab opens. */
  questionId?: string;
}

/** The id the server uses as collapse key for this subject (05 §7.1). */
export const collapseIdOf = (d: Pick<AnswerDeadline, "gameId" | "subject">) =>
  `${d.gameId}:${d.subject}`;

const instantString = (instant: Temporal.Instant) =>
  instant.toString({ fractionalSecondDigits: 3 }) as InstantString;

/**
 * Reminders for one answer deadline that are still ahead of `now`: T−2 min,
 * T−30 s, T+0, then every 2 min up to the horizon.
 */
export function planAnswerReminders(
  d: AnswerDeadline,
  now: Temporal.Instant,
): LocalNotification[] {
  const collapseId = collapseIdOf(d);
  // N8 and N9 open the question (03 §7.2), as the pushes of the same deadline do.
  const route = notificationRoute("answerDeadlineWarning", {
    gameId: d.gameId,
    questionId: d.questionId,
  });
  const make = (
    fireAt: Temporal.Instant,
    stage: string,
    messageKey: string,
  ): LocalNotification | null =>
    Temporal.Instant.compare(fireAt, now) <= 0 ? null : {
      id: `${collapseId}:${stage}`,
      fireAt: instantString(fireAt),
      messageKey,
      args: { question: d.question },
      category: "deadline",
      threadId: d.gameId,
      collapseId,
      route,
    };

  const out: (LocalNotification | null)[] = [
    make(d.deadline.add({ seconds: -120 }), "t-120", TWO_MINUTES_KEY),
    make(d.deadline.add({ seconds: -30 }), "t-30", THIRTY_SECONDS_KEY),
  ];
  out.push(make(d.deadline, "t+0", OVERDUE_KEY));
  for (
    let offset = OVERDUE_INTERVAL_SECONDS;
    offset <= OVERDUE_HORIZON_SECONDS;
    offset += OVERDUE_INTERVAL_SECONDS
  ) {
    out.push(
      make(
        d.deadline.add({ seconds: offset }),
        `t+${offset}`,
        STILL_OVERDUE_KEY,
      ),
    );
  }
  return out.filter((n): n is LocalNotification => n !== null);
}

interface Stored {
  /** What the schedule was built from. A change means a new schedule. */
  fingerprint: string;
  ids: string[];
}

const STORAGE_KEY = "jetlag.reminders";

export interface ReminderScheduler {
  /**
   * Makes the scheduled reminders match `deadlines`: new and changed ones are
   * (re)scheduled, ones that are gone (answered, cancelled) are cancelled.
   * Cheap to call on every state change and on app start.
   */
  sync(deadlines: readonly AnswerDeadline[]): Promise<void>;
}

export interface ReminderSchedulerOptions {
  push: Pick<JetlagBridge["push"], "scheduleLocal" | "cancelLocal">;
  clock: { now(): Temporal.Instant };
  /** Remembers what is scheduled across app starts. Without it only this run knows. */
  storage?: KeyValueStorage | null;
}

export function createReminderScheduler(
  options: ReminderSchedulerOptions,
): ReminderScheduler {
  const { push, clock } = options;
  const storage = options.storage ?? null;

  const load = (): Record<string, Stored> => {
    try {
      const raw = storage?.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) as Record<string, Stored> : {};
    } catch {
      return {};
    }
  };
  const save = (state: Record<string, Stored>) => {
    try {
      storage?.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Blocked storage: the next run schedules again, which is harmless.
    }
  };

  // Syncs run one after another, so two quick state changes can't interleave
  // their schedule and cancel calls.
  let queue: Promise<void> = Promise.resolve();
  let memory: Record<string, Stored> | null = null;

  async function run(deadlines: readonly AnswerDeadline[]): Promise<void> {
    const state = memory ?? load();
    const next: Record<string, Stored> = {};
    const now = clock.now();
    const cancel: string[] = [];
    const schedule: LocalNotification[] = [];

    for (const d of deadlines) {
      const key = collapseIdOf(d);
      const fingerprint = `${d.deadline.toString()}|${d.question}|${
        d.questionId ?? ""
      }`;
      const plan = planAnswerReminders(d, now);
      const old = state[key];
      if (old && old.fingerprint === fingerprint) {
        next[key] = old;
        continue;
      }
      const ids = plan.map((n) => n.id);
      schedule.push(...plan);
      if (old) cancel.push(...old.ids.filter((id) => !ids.includes(id)));
      next[key] = { fingerprint, ids };
    }
    for (const [key, old] of Object.entries(state)) {
      if (!(key in next)) cancel.push(...old.ids);
    }

    // Schedule first: ids that stay are replaced, not dropped and re-added.
    if (schedule.length > 0) await push.scheduleLocal(schedule);
    if (cancel.length > 0) await push.cancelLocal(cancel);
    memory = next;
    save(next);
  }

  return {
    sync(deadlines) {
      const result = queue.then(() => run(deadlines));
      queue = result.catch(() => {});
      return result;
    },
  };
}
