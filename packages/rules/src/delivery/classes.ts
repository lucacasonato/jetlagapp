// Which intents may be queued offline, and how the server judges a late one
// (01 §8.2 "Offline" column, §8.6, V2-5). This is data the client reads: the
// outbox queues an intent only when its class allows it, and the UI shows the
// behaviour of the class.
//
// - Q queue and apply: commutative, no deadline. Optimistic UI.
// - R queue, judged at receipt: valid to send offline, but the outcome depends
//   on the state when the server gets it. No state change until acknowledged.
// - O online only: needs the server's RNG, a fresh computed condition, or a
//   shared-state change confirmed before anyone acts on it. Never queued.
//
// `clientCreatedAt` is for display only. The server decides by receipt time
// (`DecideContext.now`), which is why no machine reads the envelope.
import { seconds, ZERO } from "@jetlag/time";
import type { MembershipId } from "../game/state.ts";
import type { PlayIntent } from "../run/state.ts";

export type OfflineClass = "Q" | "R" | "O";

/** A system intent is never sent by a client. */
export type IntentClass = OfflineClass | "system";

export interface ClassBehavior {
  /** The client may keep the intent in its outbox while offline. */
  queueable: boolean;
  /** The UI shows the result before the server acknowledges it. */
  optimisticUi: boolean;
  /** The outcome depends on the state and time at receipt. */
  judgedAtReceipt: boolean;
  /** The UI shows a pending card and "not delivered". */
  showUndelivered: boolean;
}

export const CLASS_BEHAVIOR: Readonly<Record<OfflineClass, ClassBehavior>> = {
  Q: {
    queueable: true,
    optimisticUi: true,
    judgedAtReceipt: false,
    showUndelivered: false,
  },
  R: {
    queueable: true,
    optimisticUi: false,
    judgedAtReceipt: true,
    showUndelivered: true,
  },
  O: {
    queueable: false,
    optimisticUi: false,
    judgedAtReceipt: true,
    showUndelivered: false,
  },
};

/**
 * One entry per intent of the play machine: a new intent without a class does
 * not compile. The extra keys are the intents of §8.2 that belong to later
 * modules, so the client already knows how to treat them.
 */
export const INTENT_CLASSES:
  & { readonly [T in PlayIntent["type"]]: IntentClass }
  & Readonly<Record<string, IntentClass>> = {
    // Game lifecycle.
    StartGame: "O",
    Pause: "R",
    ApproveResume: "R",
    ForceResume: "O",
    ConfirmBackAtPosition: "R",
    EndGameDay: "O",
    ConfirmGameDayStart: "R",
    HostStartGameDay: "O",
    LeaveGame: "R",
    AbandonGame: "O",
    AssignHiderTeam: "system",
    CompleteGame: "system",
    // Runs.
    StartHidingPeriod: "R",
    // Testing only. Judged against the state at receipt, so never queued.
    TestSkipHiding: "O",
    DeclareStation: "R",
    SetLocationAnchor: "O",
    DeclareEndGame: "R",
    CorrectHidingSpot: "R",
    ClaimFound: "R",
    ConfirmFound: "R",
    DisputeFound: "R",
    AbortRun: "O",
    DetectEndGame: "system",
    OutageGrace: "system",
    ScoreRun: "system",
    // Questions.
    StartThermometer: "R",
    CancelThermometer: "R",
    AskQuestion: "R",
    // The answer counts at receipt; a photo is committed by hash (§8.2).
    SendAnswer: "R",
    // Offline the client computes locally.
    RefreshComputation: "O",
    ApplyVeto: "system",
    ApplyRandomize: "system",
    CheckAssertedAnswer: "system",
    // Deck and scoring.
    EarnReward: "system",
    GrantDraw: "system",
    SetRewardModifier: "system",
    ChangeHandLimit: "system",
    ResolveDrawOffer: "R",
    DiscardCards: "R",
    RegisterWatch: "system",
    AwardBonus: "system",
    AnswerSettlementPrompt: "R",
    AssignDuplicate: "R",
    // Curses. A cast is judged against fresh positions at receipt.
    StartCurseCost: "R",
    AbandonCurseCost: "R",
    CastCurse: "O",
    ConfirmCurseClear: "R",
    DisputeCurseClear: "R",
    StartCurseDwell: "R",
    ClaimCurseClear: "R",
    SatisfyCurseConstraint: "R",
    StartCurseCooldown: "R",
    ReportWatchFailure: "Q",
    // Corrections and disputes: judged against the state at receipt.
    ProposeCorrection: "R",
    ApproveCorrection: "R",
    RejectCorrection: "R",
    ForceCorrection: "O",
    OpenDispute: "R",
    WithdrawDispute: "R",
    RescoreRuns: "system",
    // Later modules (§8.2).
    PlayVeto: "R",
    PlayRandomize: "R",
    PlayDiscardXDrawY: "O",
    PlayDrawExpand: "O",
    PlayDuplicate: "O",
    PlayMove: "O",
    PlaceTimeTrap: "O",
    TriggerTimeTrap: "Q",
    SubmitCurseAttempt: "Q",
    HangmanGuess: "R",
    HangmanReply: "R",
    LongShotGuess: "R",
    SniperPhoto: "R",
    SoothsayerPredict: "R",
    GildedChoose: "O",
    DrainedBrainChoose: "O",
    ProphetReorder: "O",
    EmptyMindPick: "O",
    SpottyMemoryMapping: "R",
    // Powerups, hangman and Spotty Memory (RULES-08, 10a, 10b). A roll or a
    // draw needs the server; the rest is judged at receipt or commutes.
    PlayDrawPowerup: "O",
    EnterRandomizeRoll: "R",
    SubmitRandomizeRadius: "R",
    LogHangmanResult: "R",
    SetSpottyMapping: "Q",
    RollSpottyCategory: "O",
    CompleteForcedAction: "Q",
    // Expansion curses (RULES-11b): both are judged against live state.
    // Deck operations of the expansion curses (RULES-11c). The system opens and
    // lapses them; the hider's own picks are judged against live state.
    RemoveFromDeck: "system",
    OpenReorder: "system",
    OpenSearch: "system",
    LapseSearch: "system",
    ReorderTop: "O",
    SearchPick: "O",
    SubmitSniperPhoto: "O",
    ConfirmSniperPhoto: "O",
    RejectSniperPhoto: "O",
    PredictQuestion: "O",
    GuessLongShotStation: "O",
    PostMessage: "Q",
    React: "Q",
    LocationBatch: "Q",
    // Feed (SRV-11): commutative edits of chat state are fine to queue.
    EditMessage: "Q",
    DeleteMessage: "Q",
    AddReaction: "Q",
    RemoveReaction: "Q",
    MarkChannelRead: "Q",
    MarkVoicePlayed: "Q",
    // Seekers' map annotations (SRV-22): last writer wins on the edit time, a
    // delete is final, so they commute and may wait offline.
    AddAnnotation: "Q",
    EditAnnotation: "Q",
    DeleteAnnotation: "Q",
    ReportMediaReady: "system",
  };

/** `O` for an intent the table does not know: the safe class. */
export function intentClass(type: string): IntentClass {
  return Object.hasOwn(INTENT_CLASSES, type) ? INTENT_CLASSES[type]! : "O";
}

/** True when the client outbox may hold the intent while offline. */
export function mayQueueOffline(type: string): boolean {
  const c = intentClass(type);
  return c !== "system" && CLASS_BEHAVIOR[c].queueable;
}

// ---------------------------------------------------------------------------
// Envelope and delivery

/** What a client sends with every intent (§8.6). */
export interface IntentEnvelope<T> {
  /** UUIDv7 made on the device. The idempotency key. */
  intentId: string;
  membershipId: MembershipId;
  deviceId: string;
  /** Skew-corrected device time. Informational only. */
  clientCreatedAt: Temporal.Instant;
  /** The last event seq the client had applied when it made the intent. */
  basedOnSeq: number;
  payload: T;
}

/** How late an intent arrived, for the audit trail ("sent 14:02, delivered 14:09"). */
export interface Delivery {
  sentAt: Temporal.Instant;
  receivedAt: Temporal.Instant;
  /** `PT0S` when the clock of the device ran ahead of the server. */
  delay: Temporal.Duration;
  /** The intent sat in an outbox long enough to matter. */
  delayed: boolean;
}

/** Later than this counts as delivered late in the audit. */
export const DELIVERY_NOTICE = seconds(5);

export function deliveryOf(
  sentAt: Temporal.Instant,
  receivedAt: Temporal.Instant,
): Delivery {
  const raw = receivedAt.since(sentAt);
  const delay = raw.sign < 0 ? ZERO : raw;
  return {
    sentAt,
    receivedAt,
    delay,
    delayed: Temporal.Duration.compare(delay, DELIVERY_NOTICE) > 0,
  };
}

/**
 * The events after `basedOnSeq`, so a rejection can show the client why its
 * view was stale (§8.6). Intents are never silently re-targeted.
 */
export function newerThan<E extends { seq: number }>(
  events: readonly E[],
  basedOnSeq: number,
): E[] {
  return events.filter((e) => e.seq > basedOnSeq);
}
