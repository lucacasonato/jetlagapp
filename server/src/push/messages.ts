// The notifications this server can send and their catalog keys (05 §7.3,
// 03 §7.2). Each id has a `.title` and a `.body` in `messages/en/push.json`.
// The keys are written out so the i18n usage check sees them as used.
export const PUSH_MESSAGES = {
  generic: ["push.generic.title", "push.generic.body"],
  game_started: ["push.game_started.title", "push.game_started.body"],
  game_paused: ["push.game_paused.title", "push.game_paused.body"],
  game_resumed: ["push.game_resumed.title", "push.game_resumed.body"],
  game_resume_forced: [
    "push.game_resume_forced.title",
    "push.game_resume_forced.body",
  ],
  game_day_ended: ["push.game_day_ended.title", "push.game_day_ended.body"],
  game_day_starting: [
    "push.game_day_starting.title",
    "push.game_day_starting.body",
  ],
  game_day_started: [
    "push.game_day_started.title",
    "push.game_day_started.body",
  ],
  hard_out_reached: [
    "push.hard_out_reached.title",
    "push.hard_out_reached.body",
  ],
  game_ended: ["push.game_ended.title", "push.game_ended.body"],
  game_abandoned: ["push.game_abandoned.title", "push.game_abandoned.body"],
  run_planning_hider: [
    "push.run_planning_hider.title",
    "push.run_planning_hider.body",
  ],
  hiding_period_started_hider: [
    "push.hiding_period_started_hider.title",
    "push.hiding_period_started_hider.body",
  ],
  hiding_period_started_seekers: [
    "push.hiding_period_started_seekers.title",
    "push.hiding_period_started_seekers.body",
  ],
  hiding_period_ended_hider: [
    "push.hiding_period_ended_hider.title",
    "push.hiding_period_ended_hider.body",
  ],
  seeking_started: [
    "push.seeking_started.title",
    "push.seeking_started.body",
  ],
  end_game_started_hider: [
    "push.end_game_started_hider.title",
    "push.end_game_started_hider.body",
  ],
  end_game_announced: [
    "push.end_game_announced.title",
    "push.end_game_announced.body",
  ],
  found_claimed_by_seekers: [
    "push.found_claimed_by_seekers.title",
    "push.found_claimed_by_seekers.body",
  ],
  found_claimed_by_hider: [
    "push.found_claimed_by_hider.title",
    "push.found_claimed_by_hider.body",
  ],
  found_disputed: ["push.found_disputed.title", "push.found_disputed.body"],
  run_scored: ["push.run_scored.title", "push.run_scored.body"],
  run_aborted: ["push.run_aborted.title", "push.run_aborted.body"],
  tracker_stale: ["push.tracker_stale.title", "push.tracker_stale.body"],
  // Operator alert for admins, not a game notification.
  bundle_frozen: ["push.bundle_frozen.title", "push.bundle_frozen.body"],
  // The test notification of the settings (03 §2.5 P4).
  test_notification: [
    "push.test_notification.title",
    "push.test_notification.body",
  ],
} as const satisfies Record<string, readonly [string, string]>;

export type PushId = keyof typeof PUSH_MESSAGES;

export type PushMessageKey = (typeof PUSH_MESSAGES)[PushId][number];

/** `title` and `body` keys of a notification. */
export function messageKeys(id: PushId): { title: string; body: string } {
  const [title, body] = PUSH_MESSAGES[id];
  return { title, body };
}

/**
 * The row of 03 §7.2 a push stands for, by the id after `notif.`. It sets where
 * a tap opens and which category the person can switch off (`@jetlag/api`,
 * `NOTIFICATION_TYPES`). Three pushes have no row: the generic fallback opens
 * the app's start, the operator alert opens the admin screen and the test
 * opens the notification settings.
 */
export const PUSH_TYPES: Readonly<
  Record<PushId, string | "generic" | "operator" | "test">
> = {
  generic: "generic",
  game_started: "gameStarting",
  game_paused: "gamePaused",
  game_resumed: "gameResumed",
  game_resume_forced: "gameForceResumed",
  game_day_ended: "gameDayEnded",
  game_day_starting: "gameDayStarting",
  game_day_started: "gameDayStarting",
  hard_out_reached: "hardOutApproaching",
  game_ended: "gameOver",
  game_abandoned: "gameOver",
  run_planning_hider: "yourTurnToHide",
  hiding_period_started_hider: "yourTurnToHide",
  hiding_period_started_seekers: "runStartedSeekers",
  hiding_period_ended_hider: "confirmStation",
  seeking_started: "seekingStarted",
  end_game_started_hider: "endGameStarted",
  end_game_announced: "endGameBegun",
  found_claimed_by_seekers: "foundConfirm",
  found_claimed_by_hider: "foundConfirm",
  found_disputed: "foundConfirm",
  run_scored: "runEnded",
  run_aborted: "runEnded",
  tracker_stale: "trackerStale",
  bundle_frozen: "operator",
  test_notification: "test",
};
