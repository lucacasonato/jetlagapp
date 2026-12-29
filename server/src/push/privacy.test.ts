// No hider-sensitive data in any push (03 §7.1, 05 §7.3, D6). Every event type
// gets a payload whose hider-only fields hold sentinels. Each one is fed
// through the real visibility projection and the push service, with and
// without the end-of-run and end-of-game reveals, and every push that goes
// out is searched for the sentinels. The check covers pushes to seekers and
// to the hider team: a hider's lock screen can be seen by seekers.
import { assert, assertEquals } from "@std/assert";
import {
  type GameEvent,
  gameVisibility,
  type Id,
  type MessageId,
  NO_REVEALS,
  type PayloadOf,
  type RevealState,
  type StationId,
  type Viewer,
} from "@jetlag/rules";
import { FakeClock } from "@jetlag/time";
import { openStorage } from "../db/open.ts";
import { SimScheduler } from "../game/scheduler.ts";
import type {
  PushMessage,
  PushProvider,
  PushResult,
  PushTarget,
} from "../drivers/push.ts";
import { notificationPolicy } from "./policy.ts";
import { decide, PushService } from "./service.ts";
import {
  domainEvent,
  member,
  seedDevice,
  seedUser,
  streamsOf,
  T0,
  TEAM_A,
  TEAM_B,
  testGame,
  userOf,
} from "./testing.ts";

/** Strings and numbers that only the hider team may know. */
const SECRET_STATION = "stn_SECRET_Hauptbahnhof";
const SECRET_LAT = 47.377123;
const SECRET_LON = 8.540987;
const SECRET_SPOT = { lat: SECRET_LAT, lon: SECRET_LON };
const SENTINELS = [
  "SECRET",
  "Hauptbahnhof",
  String(SECRET_LAT),
  String(SECRET_LON),
  "47.377",
  "8.540",
];

const m = member;
const CURSE = "curse1" as Id<"CurseInstance">;
const at = T0;
const seconds = (n: number) => Temporal.Duration.from({ seconds: n });

/** One payload per event type. The type makes this list exhaustive. */
const SAMPLES: { [K in GameEvent["type"]]: PayloadOf<GameEvent, K> } = {
  GameStarted: {
    hidingOrder: [TEAM_A, TEAM_B],
    rngSeedCommitment: "commitment",
    plannedEndAt: null,
  },
  HiderTeamAssigned: { teamId: TEAM_A },
  MemberLeft: { membershipId: m("cy") },
  GamePaused: {
    pauseId: "p1" as Id<"Pause">,
    reason: "safety",
    note: "SECRET note",
  },
  ResumePositionPinned: { membershipId: m("ada"), fixId: null },
  GameResumeApproved: {
    pauseId: "p1" as Id<"Pause">,
    membershipId: m("cy"),
    side: "seeker_side",
  },
  GameResumeForced: {
    pauseId: "p1" as Id<"Pause">,
    hostId: m("ada"),
    notApproved: [m("cy")],
  },
  GameResumed: { pauseId: "p1" as Id<"Pause">, via: "approvals" },
  PlayerBackAtPosition: { membershipId: m("ada") },
  GameDayEnded: { dayIndex: 1, trigger: "scheduled" },
  GameDayStartCheckOpened: { dayIndex: 2 },
  GameDayStartConfirmed: {
    dayIndex: 2,
    membershipId: m("ada"),
    teamId: TEAM_A,
  },
  GameDayStarted: { dayIndex: 2, startedBy: "host", plannedEndAt: null },
  HardOutReached: { runPolicy: "score_as_found" },
  GameEnded: { reason: "all_runs_complete" },
  GameAbandoned: {},
  RunPlanningStarted: {
    runIndex: 0,
    rotation: 0,
    hiderTeamId: TEAM_A,
    startLocation: SECRET_SPOT,
    planningLimit: null,
  },
  HidingPeriodStarted: { duration: seconds(5400), trigger: "auto" },
  HiderStationDeclared: {
    stationId: SECRET_STATION as Id<"Station">,
    declaredBy: m("ada"),
    farFromAnchor: false,
    auditFlagged: false,
    anchorDistanceMeters: 40,
  },
  LocationAnchorChanged: { membershipId: m("bo") },
  HidingPeriodEnded: {},
  TestHidingSkipped: { scheduledEndAt: at },
  ZoneChanged: {
    validFrom: at,
    stationId: SECRET_STATION as Id<"Station">,
    center: SECRET_SPOT,
    baseRadius: {
      imperial: { unit: "mi", value: 0.5 },
      metric: { unit: "km", value: 0.8 },
    },
    radiusFactor: 1,
    cause: "hiding_period_end",
  },
  EndGameDetected: { seekerId: m("cy"), offTransitFor: seconds(120) },
  EndGameStarted: { source: "computed", hidingSpot: SECRET_SPOT },
  HidingSpotCorrected: {
    from: SECRET_SPOT,
    to: SECRET_SPOT,
    distanceMeters: 20,
  },
  EndGameAnnounced: {},
  HiderFoundClaimed: { claimantId: m("cy"), claimantSide: "seeker_side" },
  HiderFoundConfirmed: { confirmedBy: m("ada"), via: "other_side" },
  HiderFoundDisputed: { disputedBy: m("ada") },
  ClaimDeadlineExtended: { from: at, to: at, extendBy: seconds(60) },
  RunHardOutSettled: { stoppedAt: at },
  RunSniped: { curseId: "c1", by: m("cy"), stoppedAt: at },
  RunScored: {
    version: 1,
    score: {
      hiderClock: seconds(12527),
      seventhSeal: seconds(0),
      base: seconds(12527),
      handFixed: seconds(300),
      handPct: seconds(0),
      duplicate: seconds(0),
      duplicateAssignments: [],
      tinyMultiplier: 1,
      handBonus: seconds(300),
      awards: seconds(0),
      total: seconds(12827),
      computedAt: at,
      finalizedAt: null,
    },
  },
  RunAborted: { reason: "host" },
  RunRevealed: {},
  DeckShuffled: {
    order: [{ id: "c1" as never, defId: "secret_card" as never }],
  },
  DiscardPileReshuffled: { order: [] },
  DrawPileReshuffled: {
    order: [{ id: "c1" as never, defId: "secret_card" as never }],
    cause: "x_curse_five_minute_king",
  },
  CardsRemovedFromRun: {
    cardIds: ["c1" as never],
    cause: "x_curse_five_minute_king",
    count: 1,
  },
  DeckReorderOpened: {
    curseId: CURSE,
    cards: [{ id: "c1" as never, defId: "secret_card" as never }],
  },
  DeckReordered: { curseId: CURSE, order: ["c1" as never] },
  DeckSearchOpened: {
    curseId: CURSE,
    picks: 3,
    cards: [{ id: "c1" as never, defId: "secret_card" as never }],
  },
  DeckSearched: {
    curseId: CURSE,
    picked: ["c1" as never],
    lapsed: false,
    handSize: 4,
  },
  RewardPlanned: {
    questionId: "q1" as Id<"Question">,
    steps: [],
    skipped: null,
    chaliceConsumed: false,
  },
  DrawQueued: {
    draw: {
      source: { kind: "powerup", cardId: "c1" as never },
      draw: 2,
      keep: 1,
      sequenceIndex: 1,
      sequenceLength: 1,
      pickWindow: null,
    },
  },
  DrawOfferCreated: {
    offerId: "offer1" as Id<"DrawOffer">,
    source: { kind: "powerup", cardId: "c1" as never },
    revealed: [{ id: "c1" as never, defId: "secret_card" as never }],
    keep: 1,
    sequenceIndex: 1,
    sequenceLength: 1,
    pickBy: null,
  },
  DrawOfferResolved: {
    offerId: "offer1" as Id<"DrawOffer">,
    kept: ["c1" as never],
    discarded: [],
    castNow: [],
    handSize: 3,
    auto: false,
  },
  CardsDrawnDirect: {
    source: { kind: "powerup", cardId: "c1" as never },
    cards: [{ id: "c1" as never, defId: "secret_card" as never }],
    castNow: [],
    handSize: 3,
    sequenceIndex: 1,
    sequenceLength: 1,
  },
  CardsDiscarded: {
    cardIds: ["c1" as never],
    reason: "voluntary",
    to: "discard",
    handSize: 2,
  },
  HandLimitChanged: { delta: 1, unlimited: false, cause: "secret_card" },
  RewardModifierChanged: { modifier: "no_more_draws" },
  PickWindowExtended: { from: at, to: at, extendBy: seconds(60) },
  WatchRegistered: {
    watchId: "w1" as Id<"Watch">,
    failure: "secret_card",
    award: seconds(300),
    defId: "secret_card" as never,
  },
  SettlementPromptAnswered: {
    watchId: "w1" as Id<"Watch">,
    answeredBy: "system",
    failed: false,
  },
  BonusAwarded: {
    awardId: "a1" as Id<"BonusAward">,
    source: { kind: "time_trap" },
    amount: seconds(300),
  },
  DuplicateAssigned: {
    duplicateCardId: "c1" as never,
    copiesCardId: "c2" as never,
  },
  SettlementWindowExtended: { from: at, to: at, extendBy: seconds(60) },
  RunScoreFinalized: { version: 1 },
  ThermometerStarted: {
    catalogId: "thermometer.t1",
    startFix: { ...SECRET_SPOT, accuracyM: 5, fixAt: at },
    startManual: false,
    startedBy: m("cy"),
    reopenedFrom: null,
  },
  ThermometerCancelled: {},
  QuestionAsked: {
    questionId: "q1" as Id<"Question">,
    catalogId: "radar.r1",
    category: "radar",
    answerSource: "computed",
    askedBy: m("cy"),
    askLocation: { ...SECRET_SPOT, accuracyM: 5, fixAt: at },
    askLocationManual: false,
    customRadius: null,
    thermometer: null,
    routePattern: null,
    transitOverride: false,
    seekerSideFacts: {},
    repetition: 1,
    replacedQuestionId: null,
    tricksterWindow: null,
    deadline: seconds(300),
  },
  QuestionAutoResolved: {
    questionId: "q1" as Id<"Question">,
    outcome: "void_veto",
  },
  AnswerComputed: {
    questionId: "q1" as Id<"Question">,
    computationId: "c1",
    status: "ok",
    hiderFix: { ...SECRET_SPOT, accuracyM: 5, fixAt: at },
    answer: { kind: "yes" },
    borderline: true,
    trace: { note: "SECRET trace" },
  },
  QuestionVetoed: { questionId: "q1" as Id<"Question">, cardId: "SECRET_card" },
  QuestionRandomized: {
    questionId: "q1" as Id<"Question">,
    replacementId: "q2" as Id<"Question">,
    via: "card",
    cardId: "SECRET_card",
    pick: "radar.r2",
    poolSize: 8,
    roll: null,
  },
  QuestionDeadlinePassed: { questionId: "q1" as Id<"Question"> },
  DeadlineReminderDue: {
    questionId: "q1" as Id<"Question">,
    offset: seconds(120),
  },
  QuestionAnswered: {
    questionId: "q1" as Id<"Question">,
    answer: { kind: "yes" },
    publicProvenance: "computed",
    late: false,
    receivedAt: at,
    overdueSince: null,
  },
  QuestionAnswerProvenance: {
    questionId: "q1" as Id<"Question">,
    provenance: "trickster_override",
    computationId: "c1",
    answerFix: { ...SECRET_SPOT, accuracyM: 5, fixAt: at },
    clientAnswerDiffered: false,
    computedAnswer: { kind: "no" },
    tricksterInstance: "SECRET_curse",
    sentBy: m("cy"),
    clientCreatedAt: null,
  },
  AssertedAnswerChecked: {
    questionId: "q1" as Id<"Question">,
    asserted: { kind: "no" },
    computed: { kind: "yes" },
    matches: false,
  },
  QuestionRewardEarned: {
    questionId: "q1" as Id<"Question">,
    category: "radar",
    repetition: 1,
    steps: [{ draw: 2, keep: 1 }],
    soothsayerFactor: 3,
    chaliceBonusDraw: 0,
  },
  QuestionClosed: { questionId: "q1" as Id<"Question"> },
  QuestionDeadlinesExtended: {
    from: at,
    to: at,
    extendBy: seconds(60),
    questionIds: ["q1" as Id<"Question">],
  },

  // Curses. Condition inputs and the casting are hider-only.
  CurseCastingStarted: {
    castId: "cast1" as PayloadOf<GameEvent, "CurseCastingStarted">["castId"],
    cardId: "card1" as PayloadOf<GameEvent, "CurseCastingStarted">["cardId"],
    defId: "curse_cairn",
    startedAt: at,
    mustCastImmediately: true,
  },
  CurseCastingAbandoned: {
    castId: "cast1" as PayloadOf<GameEvent, "CurseCastingAbandoned">["castId"],
  },
  CurseConditionsEvaluated: {
    curseId: CURSE,
    cardId: "card1" as PayloadOf<
      GameEvent,
      "CurseConditionsEvaluated"
    >["cardId"],
    defId: "curse_bridge_troll",
    results: [{
      conditionId: "seekers_far_from_hider",
      level: "computed",
      outcome: "met",
      evaluatedAt: at,
      report: {
        check: "computed",
        pass: true,
        seekers: [],
        facts: { hiderStation: SECRET_STATION, lat: SECRET_LAT },
      },
    }],
  },
  CurseCostFailed: {
    cardId: "card1" as PayloadOf<GameEvent, "CurseCostFailed">["cardId"],
    defId: "x_curse_pong_champion",
  },
  CurseFizzled: {
    cardId: "card1" as PayloadOf<GameEvent, "CurseFizzled">["cardId"],
    defId: "curse_gamblers_feet",
    face: 2,
    source: "server",
  },
  CurseCast: {
    curseId: CURSE,
    cardId: "card1" as PayloadOf<GameEvent, "CurseCast">["cardId"],
    defId: "curse_right_turn",
    params: {},
    cost: {
      evidence: [],
      record: null,
      dice: null,
      conditions: [],
      costTimer: null,
    },
    serverDie: false,
    forfeit: false,
    gate: null,
    timed: null,
    constraint: null,
    autoClear: null,
    watch: null,
    persistent: false,
    subgame: null,
    special: null,
  },
  CurseDwellStarted: { curseId: CURSE, by: m("cy") },
  CurseClearClaimed: {
    curseId: CURSE,
    attemptId: "a1",
    by: m("cy"),
    evidence: [],
  },
  CurseClearConfirmed: {
    curseId: CURSE,
    attemptId: "a1",
    via: "hider",
    confirmedBy: m("ada"),
  },
  CurseClearDisputed: { curseId: CURSE, attemptId: "a1", by: m("ada") },
  CurseClaimDeadlineExtended: {
    curseId: CURSE,
    from: at,
    to: at,
    extendBy: seconds(60),
  },
  CurseHangmanLossLogged: { curseId: CURSE, by: m("cy"), losses: 1 },
  CurseCooldownStarted: {
    curseId: CURSE,
    key: "attempt",
    duration: seconds(60),
  },
  CurseConstraintSatisfied: { curseId: CURSE, by: m("cy"), evidence: [] },
  CurseCounterDecremented: { curseId: CURSE, remaining: 0, questionId: "q1" },
  CurseRewardForfeitUsed: { curseId: CURSE, questionId: "q1" },
  CurseWatchTriggered: {
    curseId: CURSE,
    failure: "souvenir_lost",
    by: m("cy"),
    triggers: 1,
  },
  CurseSpottyMappingSet: {
    curseId: CURSE,
    mapping: ["radar", "matching", "measuring", "thermometer", "photo"],
    by: m("cy"),
  },
  CurseCategoryRolled: {
    curseId: CURSE,
    face: 3,
    category: "measuring",
    source: "server",
    serverDice: 2,
    by: m("cy"),
  },
  CurseForcedActionDone: { curseId: CURSE, by: m("cy") },
  CurseExpired: { curseId: CURSE },
  CurseEnded: { curseId: CURSE, reason: "expired" },
  PowerupPlayed: {
    cardId: "SECRET_card" as Id<"Card">,
    defId: "veto",
    // The silent case: hider team only.
    isPublic: false,
  },
  DuplicatePlayed: {
    cardId: "SECRET_card" as Id<"Card">,
    copiedCardId: "SECRET_card2" as Id<"Card">,
    copiedDefId: "veto",
    isPublic: false,
  },
  // The original station is public, the new one is not.
  MoveStarted: {
    originalStation: "stn_original" as StationId,
    duration: seconds(600),
  },
  MoveStationDeclared: {
    stationId: SECRET_STATION as StationId,
    declaredBy: m("hider"),
    farFromAnchor: false,
    auditFlagged: false,
    anchorDistanceMeters: 12,
  },
  MoveEnded: { endedAt: at },
  RandomizeRollRequested: {
    questionId: "q1" as Id<"Question">,
    pool: ["radar.r2", "radar.r3"],
    cardId: "SECRET_card" as Id<"Card">,
    hiderFix: { ...SECRET_SPOT, accuracyM: 5, fixAt: at },
  },
  RandomizeRadiusRequested: {
    questionId: "q1" as Id<"Question">,
    pick: "radar.choose",
    roll: 2,
    cardId: "SECRET_card" as Id<"Card">,
    hiderFix: { ...SECRET_SPOT, accuracyM: 5, fixAt: at },
  },

  // Expansion curses. The lie, the Gilded question, the prediction, the
  // station of a Long Shot and the Post Office address are secrets.
  CurseWindowAdvanced: {
    curseId: CURSE,
    questionId: "q1",
    remaining: 2,
    roll: { face: 3, effect: "veto" },
  },
  TricksterLieUsed: { curseId: CURSE, questionId: "q1" },
  CurseSecretChosen: { curseId: CURSE, catalogId: "matching.SECRET_zoo" },
  CurseTrapTriggered: {
    curseId: CURSE,
    questionId: "q1",
    catalogId: "radar.r1",
  },
  SoothsayerPredicted: { curseId: CURSE, catalogId: "matching.SECRET_zoo" },
  SoothsayerResolved: {
    curseId: CURSE,
    questionId: "q1",
    predicted: "matching.SECRET_zoo",
    actual: "radar.r1",
    hit: false,
  },
  TrackerReversed: { curseId: CURSE },
  LongShotResolved: {
    curseId: CURSE,
    outcome: "correct",
    by: m("cy"),
    guess: SECRET_STATION,
    freeze: null,
  },
  LongShotDeadlineExtended: {
    curseId: CURSE,
    from: at,
    to: at,
    extendBy: seconds(60),
  },
  // Public: the photo, the verdict and the end of the run are shown to everyone.
  SniperPhotoSubmitted: {
    curseId: CURSE,
    by: m("cy"),
    capturedAt: at,
    evidence: [{ kind: "photo", ref: "media_1" }],
  },
  SniperResolved: { curseId: CURSE, outcome: "caught", by: m("ada") },
  SniperDeadlineExtended: {
    curseId: CURSE,
    target: "photo",
    from: at,
    to: at,
    extendBy: seconds(60),
  },
  CurseAreaBanned: {
    curseId: CURSE,
    questionId: "q1",
    center: { lat: 47.1, lon: 8.1 },
  },
  CurseHomeAddressShared: { curseId: CURSE, address: "SECRET Street 1" },
  // Public: the trapped station and its value are shown to everyone.
  TimeTrapPlaced: {
    trapId: "trap_1" as Id<"TimeTrap">,
    stationId: "stn_trapped" as StationId,
    placedAtHiderClock: seconds(600),
    interval: seconds(900),
    step: seconds(240),
  },
  TimeTrapTriggered: {
    trapId: "trap_1" as Id<"TimeTrap">,
    stationId: "stn_trapped" as StationId,
    value: seconds(480),
    passedAt: at,
    by: m("cy"),
    override: false,
  },
  // A hider-team correction: the replacements and reason hold the secrets.
  CorrectionProposed: {
    correctionId: "c1" as Id<"Correction">,
    kind: "change_station",
    proposedBy: m("ada"),
    runId: null,
    targetSeqs: [4, 9],
    replacements: [{
      type: "HiderStationDeclared",
      payload: { stationId: SECRET_STATION, center: SECRET_SPOT },
      visibility: "hider_team",
    }],
    reason: "SECRET reason",
    approvalPolicy: "hider_team",
    scope: "hider_team",
    disputeId: null,
  },
  CorrectionApproved: {
    correctionId: "c1" as Id<"Correction">,
    by: m("cy"),
    via: "player",
  },
  CorrectionRejected: { correctionId: "c1" as Id<"Correction">, by: m("cy") },
  CorrectionExpired: {
    correctionId: "c1" as Id<"Correction">,
    because: "c2" as Id<"Correction">,
  },
  CorrectionApplied: {
    correctionId: "c1" as Id<"Correction">,
    kind: "change_station",
    targetSeqs: [4, 9],
    via: "approvals",
    scope: "hider_team",
    disputeId: null,
  },
  ClockAdjusted: {
    correctionId: "c1" as Id<"Correction">,
    runId: "run_1" as Id<"Run">,
    delta: seconds(90),
  },
  DisputeOpened: {
    disputeId: "d1" as Id<"Dispute">,
    subject: { kind: "question", id: "q1" },
    openedBy: m("cy"),
    evidenceSeqs: [3],
    pauseRequested: false,
  },
  DisputeResolved: {
    disputeId: "d1" as Id<"Dispute">,
    outcome: "overturned",
    correctionId: "c1" as Id<"Correction">,
  },
  // Chat of the hider team: the text is a secret, and only their own streams
  // carry it.
  MessagePosted: {
    messageId: "msg_1" as MessageId,
    channel: "team:team_a",
    recipients: [m("ada"), m("bo")],
    author: m("ada"),
    body: {
      kind: "text",
      text: "SECRET we are at Hauptbahnhof",
      blocks: [{
        t: "p",
        c: [{ t: "text", v: "SECRET we are at Hauptbahnhof" }],
      }],
      mentions: [],
    },
    replyTo: null,
    softBlockOverridden: null,
  },
  MessageEdited: {
    messageId: "msg_1" as MessageId,
    channel: "team:team_a",
    recipients: [m("ada"), m("bo")],
    author: m("ada"),
    body: {
      kind: "text",
      text: "SECRET Hauptbahnhof, platform 4",
      blocks: [{
        t: "p",
        c: [{ t: "text", v: "SECRET Hauptbahnhof, platform 4" }],
      }],
    },
  },
  MessageDeleted: {
    messageId: "msg_1" as MessageId,
    channel: "team:team_a",
    recipients: [m("ada"), m("bo")],
    author: m("ada"),
  },
  ReactionAdded: {
    messageId: "msg_1" as MessageId,
    channel: "team:team_a",
    recipients: [m("ada"), m("bo")],
    emoji: "👀",
    by: m("bo"),
  },
  ReactionRemoved: {
    messageId: "msg_1" as MessageId,
    channel: "team:team_a",
    recipients: [m("ada"), m("bo")],
    emoji: "👀",
    by: m("bo"),
  },
  ChannelRead: {
    membershipId: m("bo"),
    channel: "team:team_a",
    upTo: "msg_1" as MessageId,
  },
  VoicePlayed: {
    messageId: "msg_1" as MessageId,
    by: m("bo"),
    author: m("ada"),
    notify: [m("bo"), m("ada")],
  },
  MediaReady: {
    messageId: "msg_1" as MessageId,
    channel: "team:team_a",
    recipients: [m("ada"), m("bo")],
    mediaId: "med_SECRET",
    width: 640,
    height: 480,
    duration: null,
    waveform: null,
  },
};

const RUN = "run_1" as Id<"Run">;

class Recorder implements PushProvider {
  readonly sent: { target: PushTarget; message: PushMessage }[] = [];
  send(target: PushTarget, message: PushMessage): Promise<PushResult> {
    this.sent.push({ target, message });
    return Promise.resolve({ status: "delivered" });
  }
}

function setup() {
  const storage = openStorage(":memory:");
  for (const name of ["ada", "bo", "cy", "di", "eve"]) {
    seedUser(storage.main, `usr_${name}`);
    seedDevice(storage.main, {
      id: `${name}-ios`,
      userId: `usr_${name}`,
      platform: "ios",
    });
  }
  const clock = new FakeClock(T0);
  const provider = new Recorder();
  const service = new PushService({
    main: storage.main,
    ephemeral: storage.ephemeral,
    provider,
    clock,
    scheduler: new SimScheduler(clock),
    userOf,
  });
  return { provider, service };
}

const HIDERS = ["apns-token-ada-ios", "apns-token-bo-ios"];
const SEEKERS = ["apns-token-cy-ios", "apns-token-di-ios"];

const REVEALS: Record<string, RevealState> = {
  none: NO_REVEALS,
  "run revealed": { ...NO_REVEALS, revealedRuns: new Set([RUN]) },
  "game ended": { ...NO_REVEALS, gameEnded: true },
  "tracker reversed": { ...NO_REVEALS, trackerReversedRuns: new Set([RUN]) },
};

function everything(
  push: { message: PushMessage; target: PushTarget },
): string {
  return JSON.stringify(push);
}

for (const [revealName, reveal] of Object.entries(REVEALS)) {
  Deno.test(`no hider secret reaches any push (${revealName})`, async () => {
    const { provider, service } = setup();
    let seq = 0;
    for (const type of Object.keys(SAMPLES) as GameEvent["type"][]) {
      const event = domainEvent<GameEvent>(type, SAMPLES[type] as never, {
        seq: ++seq,
        runId: RUN,
        actor: "system",
      });
      service.handleCommit("gam_1", testGame(), streamsOf([event], reveal));
    }
    await service.idle();

    assert(provider.sent.length > 0);
    for (const push of provider.sent) {
      const text = everything(push);
      for (const secret of SENTINELS) {
        assert(
          !text.includes(secret),
          `${secret} found in a push to ${push.target.token}: ${text}`,
        );
      }
    }
    // What waits in the outbox is searched too: arguments are stored there.
    for (const row of service.outbox.all()) {
      const text = JSON.stringify(row);
      for (const secret of SENTINELS) {
        assert(!text.includes(secret), `${secret} in outbox row ${row.id}`);
      }
    }
    // Both sides were covered.
    assert(provider.sent.some((p) => SEEKERS.includes(p.target.token)));
    assert(provider.sent.some((p) => HIDERS.includes(p.target.token)));
  });
}

Deno.test("a seeker is only notified of events their projection holds in full", () => {
  const seeker: Viewer = { class: "seeker_side" };
  for (const type of Object.keys(SAMPLES) as GameEvent["type"][]) {
    const event = domainEvent<GameEvent>(type, SAMPLES[type] as never, {
      runId: RUN,
    });
    for (const [name, reveal] of Object.entries(REVEALS)) {
      const projected = gameVisibility.project(event, seeker, reveal);
      const notification = projected === null
        ? undefined
        : decide(projected, "seeker_side");
      if (notification === undefined) continue;
      assertEquals(projected!.view, "full", `${type} (${name})`);
      // The args come from the payload the seeker has.
      assertEquals(
        gameVisibility.rules[type].visibility === "hider_team" ||
          gameVisibility.rules[type].visibility === "server_only",
        false,
        `${type} is hider-only but notifies seekers`,
      );
    }
  }
});

Deno.test("redacted and revealed views never push", () => {
  for (const type of Object.keys(SAMPLES) as GameEvent["type"][]) {
    const event = domainEvent<GameEvent>(type, SAMPLES[type] as never, {
      runId: RUN,
    });
    for (const viewer of ["hider_team", "seeker_side"] as const) {
      for (const reveal of Object.values(REVEALS)) {
        const projected = gameVisibility.project(
          event,
          { class: viewer },
          reveal,
        );
        if (projected === null || projected.view === "full") continue;
        assertEquals(
          decide(projected, viewer),
          undefined,
          `${type} as ${viewer}`,
        );
      }
    }
  }
});

Deno.test("hider-only events never notify seekers, whatever the payload", () => {
  const hiderOnly = Object.entries(gameVisibility.rules)
    .filter(([, rule]) => rule.visibility === "hider_team")
    .map(([type]) => type as GameEvent["type"]);
  assert(hiderOnly.length > 0);
  for (const type of hiderOnly) {
    // Even if a seeker rule is written, a seeker's stream has no full view of it.
    const event = domainEvent<GameEvent>(type, SAMPLES[type] as never, {
      runId: RUN,
    });
    const projected = gameVisibility.project(event, { class: "seeker_side" });
    assert(projected === null || projected.view !== "full", type);
  }
});

Deno.test("hider-only events push generic text or nothing to the hider team", () => {
  // The hider's own lock screen can be seen too: a push for a hider-only event
  // may only be the generic "check your game" one.
  for (const [type, rule] of Object.entries(gameVisibility.rules)) {
    if (rule.visibility !== "hider_team") continue;
    const decision = notificationPolicy[type as GameEvent["type"]].hider_team?.(
      SAMPLES[type as GameEvent["type"]] as never,
    );
    if (typeof decision !== "object" || decision === null) continue;
    assertEquals(decision.id, "end_game_started_hider", type);
    assertEquals(decision.args, undefined, type);
  }
});
