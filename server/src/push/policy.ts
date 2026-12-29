// The notification policy (05 §7.2 step 1, 03 §7.2): which projected events
// notify whom, how loudly, and with what arguments.
//
// Privacy (03 §7.1, D6). A rule runs on an event as one viewer class sees it,
// never on the domain event, and only for a `full` view. A viewer that gets a
// redacted or revealed view, or nothing, gets no push. Arguments are picked
// field by field from the payload the viewer already has, and a rule that
// needs no payload ignores it, so a hider secret that reaches a hider's own
// stream can't reach their lock screen either. Lock screens can be seen by
// seekers during the end game.
//
// `NotificationPolicy` has one entry per event type, so a new event that
// ships without a decision fails the type check.
import type { NotificationIds } from "@jetlag/api";
import type { GameEvent, PayloadOf } from "@jetlag/rules";
import type { PushId } from "./messages.ts";

/** The viewer classes that get pushes. Spectators don't (05 §4.4). */
export type PushViewer = "hider_team" | "seeker_side";

export type PushChannel = "deadlines" | "game" | "chat";

export interface Notification {
  id: PushId;
  /** `pushTimeSensitive` maps to `time-sensitive` / HIGH / `Urgency: high`. */
  level: "push" | "pushTimeSensitive";
  /** Plain values, `Temporal` values or numbers. Taken from the projected payload only. */
  args?: Readonly<Record<string, unknown>>;
  /** Pushes with the same subject replace each other (collapse id). */
  subject: string;
  /**
   * The ids the tap opens (the question, the curse). Without one for its
   * screen, the route is the screen that lists them (`@jetlag/api`).
   */
  ids?: Omit<NotificationIds, "gameId">;
  channel: PushChannel;
  /** How long the push is worth sending. Defaults by level. */
  ttl?: Temporal.Duration;
  /** The member who caused the event gets it too. Default: no (03 §7.1.5). */
  notifyActor?: boolean;
}

/**
 * What a rule decides: a push, `"inApp"` (a banner or feed item, no push),
 * or `null` (nothing).
 */
export type Decision = Notification | "inApp" | null;

type Rule<K extends GameEvent["type"]> = (
  payload: PayloadOf<GameEvent, K>,
) => Decision;

export type NotificationPolicy = {
  readonly [K in GameEvent["type"]]: {
    hider_team?: Rule<K>;
    seeker_side?: Rule<K>;
  };
};

const TIME_SENSITIVE_TTL = Temporal.Duration.from({ minutes: 10 });
const DEFAULT_TTL = Temporal.Duration.from({ hours: 1 });

/** Time to live of a push when its rule doesn't say. */
export function ttlOf(notification: Notification): Temporal.Duration {
  return notification.ttl ??
    (notification.level === "pushTimeSensitive"
      ? TIME_SENSITIVE_TTL
      : DEFAULT_TTL);
}

const push = (
  id: PushId,
  subject: string,
  extra: Partial<Notification> = {},
): Notification => ({ id, level: "push", subject, channel: "game", ...extra });

const urgent = (
  id: PushId,
  subject: string,
  extra: Partial<Notification> = {},
): Notification => ({
  id,
  level: "pushTimeSensitive",
  subject,
  channel: "game",
  ...extra,
});

/** The same rule for both sides. */
const both = <K extends GameEvent["type"]>(rule: Rule<K>) => ({
  hider_team: rule,
  seeker_side: rule,
});

const quiet = {
  hider_team: (): Decision => null,
  seeker_side: (): Decision => null,
} as const;
const inApp = {
  hider_team: (): Decision => "inApp",
  seeker_side: (): Decision => "inApp",
} as const;

export const notificationPolicy: NotificationPolicy = {
  // -- Game lifecycle ------------------------------------------------------
  GameStarted: both(() => push("game_started", "game.start")),
  HiderTeamAssigned: quiet,
  MemberLeft: inApp,
  GamePaused: both((p) =>
    urgent("game_paused", "pause", { args: { reason: p.reason } })
  ),
  // Positions are private to one player. The event is never in a team stream.
  ResumePositionPinned: quiet,
  GameResumeApproved: inApp,
  GameResumeForced: both(() => urgent("game_resume_forced", "pause")),
  GameResumed: both(() => push("game_resumed", "pause")),
  PlayerBackAtPosition: inApp,
  GameDayEnded: both((p) =>
    push("game_day_ended", "day", { args: { dayIndex: p.dayIndex } })
  ),
  GameDayStartCheckOpened: both((p) =>
    push("game_day_starting", "day", { args: { dayIndex: p.dayIndex } })
  ),
  GameDayStartConfirmed: inApp,
  GameDayStarted: both((p) =>
    urgent("game_day_started", "day", { args: { dayIndex: p.dayIndex } })
  ),
  HardOutReached: both(() => push("hard_out_reached", "hard_out")),
  GameEnded: both(() => push("game_ended", "game.end")),
  GameAbandoned: both(() => push("game_abandoned", "game.end")),

  // -- Runs ----------------------------------------------------------------
  RunPlanningStarted: {
    hider_team: () => push("run_planning_hider", "run.phase"),
    seeker_side: () => null,
  },
  HidingPeriodStarted: {
    hider_team: (p) =>
      urgent("hiding_period_started_hider", "run.phase", {
        args: { duration: p.duration },
      }),
    seeker_side: (p) =>
      push("hiding_period_started_seekers", "run.phase", {
        args: { duration: p.duration },
      }),
  },
  // Hider team only, and never text: the station is the hider's secret.
  HiderStationDeclared: { hider_team: () => "inApp", seeker_side: () => null },
  LocationAnchorChanged: { hider_team: () => "inApp", seeker_side: () => null },
  // The spot is the hider's secret until the run ends.
  HidingSpotCorrected: { hider_team: () => "inApp", seeker_side: () => null },
  HidingPeriodEnded: {
    hider_team: () => urgent("hiding_period_ended_hider", "run.phase"),
    seeker_side: () => urgent("seeking_started", "run.phase"),
  },
  // The end it causes (`HidingPeriodEnded`) is the one that notifies.
  TestHidingSkipped: quiet,
  ZoneChanged: { hider_team: () => "inApp", seeker_side: () => null },
  EndGameDetected: quiet,
  // The text is generic on purpose: the hider's lock screen can be seen.
  EndGameStarted: {
    hider_team: () => urgent("end_game_started_hider", "run.endgame"),
    seeker_side: () => null,
  },
  EndGameAnnounced: {
    hider_team: () => null,
    seeker_side: () => push("end_game_announced", "run.endgame"),
  },
  HiderFoundClaimed: {
    // The other side is asked to confirm. The claimant knows.
    hider_team: (p) =>
      p.claimantSide === "seeker_side"
        ? urgent("found_claimed_by_seekers", "found")
        : null,
    seeker_side: (p) =>
      p.claimantSide === "hider_team"
        ? urgent("found_claimed_by_hider", "found")
        : null,
  },
  HiderFoundConfirmed: inApp,
  HiderFoundDisputed: both(() => push("found_disputed", "found")),
  ClaimDeadlineExtended: quiet,
  RunHardOutSettled: inApp,
  RunSniped: inApp,
  // Hider-team only until the run is revealed (RULES-07), and a hider-only
  // event may not carry text on a lock screen: in-app for the hider team, and
  // seekers see the score at RunRevealed.
  RunScored: { hider_team: () => "inApp", seeker_side: () => null },
  RunAborted: both((p) =>
    push("run_aborted", "run.end", { args: { reason: p.reason } })
  ),
  RunRevealed: inApp,

  // -- Deck and scoring (RULES-07) -----------------------------------------
  // The deck, the offers and the hand are the hider team's, and only in-app:
  // a card name on a lock screen would leak what the hider holds.
  DeckShuffled: quiet,
  DiscardPileReshuffled: quiet,
  DrawPileReshuffled: quiet,
  CardsRemovedFromRun: quiet,
  // The hider is asked to act: in-app for the hider team, nothing for seekers.
  DeckReorderOpened: { hider_team: () => "inApp", seeker_side: () => null },
  DeckReordered: quiet,
  DeckSearchOpened: { hider_team: () => "inApp", seeker_side: () => null },
  DeckSearched: quiet,
  RewardPlanned: quiet,
  DrawQueued: quiet,
  DrawOfferCreated: { hider_team: () => "inApp", seeker_side: () => null },
  DrawOfferResolved: quiet,
  CardsDrawnDirect: quiet,
  CardsDiscarded: quiet,
  HandLimitChanged: quiet,
  RewardModifierChanged: quiet,
  PickWindowExtended: quiet,
  WatchRegistered: quiet,
  SettlementPromptAnswered: inApp,
  BonusAwarded: inApp,
  // The Duplicate choice is silent (01 §9).
  DuplicateAssigned: quiet,
  SettlementWindowExtended: quiet,
  RunScoreFinalized: inApp,

  // -- Questions (RULES-06) ------------------------------------------------
  // In-app only for now. TODO(notifications): the deadline reminders and
  // "question answered: <answer>" pushes (01 §3.4) need `push.question_*`
  // messages in the catalog first. Computations, provenance and the reward
  // are hider-only and never carry text (01 §9).
  ThermometerStarted: inApp,
  ThermometerCancelled: quiet,
  QuestionAsked: inApp,
  QuestionAutoResolved: inApp,
  AnswerComputed: quiet,
  QuestionVetoed: { hider_team: () => "inApp", seeker_side: () => null },
  QuestionRandomized: { hider_team: () => "inApp", seeker_side: () => null },
  QuestionDeadlinePassed: inApp,
  // Seekers learn of the overdue answer from QuestionDeadlinePassed.
  DeadlineReminderDue: { hider_team: () => "inApp", seeker_side: () => null },
  QuestionAnswered: inApp,
  QuestionAnswerProvenance: quiet,
  AssertedAnswerChecked: quiet,
  QuestionRewardEarned: quiet,
  QuestionClosed: quiet,
  QuestionDeadlinesExtended: inApp,
  // -- Curses (RULES-09) ---------------------------------------------------
  // In-app only for now. TODO(notifications): 03 §2.9.6 wants a push to the
  // seekers when a curse is cast; it needs `push.curse_cast.*` messages and a
  // card name argument. A casting in progress, the condition inputs, a failed
  // cost and a fizzle are hider-team only and never carry text.
  CurseCastingStarted: { hider_team: () => "inApp", seeker_side: () => null },
  CurseCastingAbandoned: quiet,
  CurseConditionsEvaluated: quiet,
  CurseCostFailed: { hider_team: () => "inApp", seeker_side: () => null },
  CurseFizzled: { hider_team: () => "inApp", seeker_side: () => null },
  CurseCast: inApp,
  CurseDwellStarted: inApp,
  // The hider is asked to confirm a clear claim.
  CurseClearClaimed: inApp,
  CurseClearConfirmed: inApp,
  CurseClearDisputed: inApp,
  CurseClaimDeadlineExtended: quiet,
  // A logged hangman loss starts a cooldown the seekers see.
  CurseHangmanLossLogged: inApp,
  CurseCooldownStarted: inApp,
  CurseConstraintSatisfied: inApp,
  CurseCounterDecremented: inApp,
  CurseRewardForfeitUsed: quiet,
  CurseWatchTriggered: inApp,
  // RULES-10b. Both sides act on these in the app, so no push: the seekers
  // roll and assign Spotty Memory's die themselves, and report the U-Turn.
  CurseSpottyMappingSet: inApp,
  CurseCategoryRolled: inApp,
  CurseForcedActionDone: inApp,
  CurseExpired: inApp,
  CurseEnded: quiet,

  // -- Powerups and the Move window (RULES-08) ------------------------------
  // In-app only for now. TODO(notifications): "the hider played Move, you are
  // frozen" and "the window is over" for seekers need `push.move_*` messages
  // in the catalog first. A card name never goes on a lock screen.
  PowerupPlayed: inApp,
  DuplicatePlayed: inApp,
  MoveStarted: inApp,
  MoveStationDeclared: { hider_team: () => "inApp", seeker_side: () => null },
  MoveEnded: inApp,
  // The seekers' part of a Randomize. The card and the fix are hider-only, so
  // seekers get the redacted view. TODO(notifications): "enter the roll" for
  // seekers needs a `push.randomize_*` message in the catalog first.
  RandomizeRollRequested: {
    hider_team: () => "inApp",
    seeker_side: () => null,
  },
  RandomizeRadiusRequested: {
    hider_team: () => "inApp",
    seeker_side: () => null,
  },
  // -- Expansion curses (RULES-11b) ----------------------------------------
  // In-app only. Everything the hider alone knows (the lie, the Gilded
  // question, a prediction) is hider-team only and never pushes text. The
  // address of Post Office reaches the seeker side in-app; a lock screen
  // never shows it.
  CurseWindowAdvanced: inApp,
  TricksterLieUsed: quiet,
  CurseSecretChosen: quiet,
  CurseTrapTriggered: inApp,
  SoothsayerPredicted: quiet,
  SoothsayerResolved: quiet,
  TrackerReversed: inApp,
  // Seekers get the verdict from a redacted or revealed view: no push.
  LongShotResolved: { hider_team: () => "inApp", seeker_side: () => null },
  LongShotDeadlineExtended: quiet,
  // Sniper (RULES-11c). TODO(notifications): the photo is time-critical for
  // the hider and wants a push once `push.sniper_*` messages exist.
  SniperPhotoSubmitted: inApp,
  SniperResolved: inApp,
  SniperDeadlineExtended: quiet,
  CurseAreaBanned: inApp,
  CurseHomeAddressShared: { seeker_side: () => "inApp" },

  // -- Time Traps (RULES-11a) -----------------------------------------------
  // Both are public. In-app only for now. TODO(notifications): N20 wants a
  // push to both sides ("Time Trap placed", "Time Trap triggered") and needs
  // `push.time_trap_*` messages in the catalog first. The station name is a
  // map thing, so it stays out of the push text.
  TimeTrapPlaced: inApp,
  TimeTrapTriggered: inApp,
  // -- Corrections and disputes (RULES-13) ---------------------------------
  // In-app only for now. TODO(notifications): "correction waiting for your
  // approval" and "dispute opened" want pushes once `push.correction_*` and
  // `push.dispute_*` messages exist. A hider-team correction reaches seekers
  // only as a bare notice, so it never gets text for them: the rule runs on a
  // full view only, and seekers get a redacted one.
  CorrectionProposed: inApp,
  CorrectionApproved: quiet,
  CorrectionRejected: inApp,
  CorrectionExpired: quiet,
  // The "state corrected" notice (01 §8.3).
  CorrectionApplied: inApp,
  ClockAdjusted: inApp,
  DisputeOpened: inApp,
  DisputeResolved: inApp,
  // -- Feed and chat (SRV-11) ----------------------------------------------
  // In-app only for now. Team and Seekers chat reaches members through their
  // own streams, not a class stream, so these rules only ever see Everyone.
  // TODO(notifications): N35 (message, mention, reaction) needs `push.chat_*`
  // messages in the catalog and a rule over the member's own stream. A chat
  // text never goes on a lock screen as it is.
  MessagePosted: inApp,
  MessageEdited: quiet,
  MessageDeleted: quiet,
  ReactionAdded: quiet,
  ReactionRemoved: quiet,
  ChannelRead: quiet,
  VoicePlayed: quiet,
  MediaReady: quiet,
};
