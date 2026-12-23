// One payload per game event type, with sentinels in everything only the hider
// team may know. The same idea as `push/privacy.test.ts` (kept apart so that
// file stays as SRV-08 left it). The mapped type makes the list exhaustive:
// a new event type does not compile until it has a sample.
import type {
  GameEvent,
  Id,
  MembershipId,
  PayloadOf,
  StationId,
} from "@jetlag/rules";
import { T0, TEAM_A, TEAM_B } from "../push/testing.ts";

const m = (id: string) => id as MembershipId;
const CURSE = "curse1" as Id<"CurseInstance">;
const at = T0;
const seconds = (n: number) => Temporal.Duration.from({ seconds: n });

/** Strings and numbers that only the hider team may know. */
export const SECRET_STATION = "stn_SECRET_Hauptbahnhof";
export const SECRET_LAT = 47.377123;
export const SECRET_LON = 8.540987;
export const SECRET_SPOT = { lat: SECRET_LAT, lon: SECRET_LON };
/** The run's start point is public: the host sets it for everyone. */
const PUBLIC_START = { lat: 46.5, lon: 7.5 };
export const SENTINELS = [
  "SECRET",
  "Hauptbahnhof",
  String(SECRET_LAT),
  String(SECRET_LON),
  "47.377",
  "8.540",
];

/** One payload per event type. The type makes this list exhaustive. */
export const SAMPLES: { [K in GameEvent["type"]]: PayloadOf<GameEvent, K> } = {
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
    note: "stretch break",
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
    startLocation: PUBLIC_START,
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
    startFix: { ...PUBLIC_START, accuracyM: 5, fixAt: at },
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
    askLocation: { ...PUBLIC_START, accuracyM: 5, fixAt: at },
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
  CurseExpired: { curseId: CURSE },
  CurseEnded: { curseId: CURSE, reason: "expired" },
  CurseHangmanLossLogged: { curseId: CURSE, by: m("cy"), losses: 1 },

  // Powerups. A silent play, the copy of a card and the Move window.
  PowerupPlayed: {
    cardId: "SECRET_card" as Id<"Card">,
    defId: "veto",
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
    declaredBy: m("ada"),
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

  // Expansion curses (RULES-11b). The Gilded question and the prediction are
  // hider secrets. A correct Long Shot guess is the D6 exception that shows the
  // station, so the sample is a timeout, whose view carries no station. The
  // Post Office address is for the seeker side only, so it holds no sentinel.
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
    outcome: "timeout",
    by: null,
    guess: null,
    freeze: seconds(1080),
  },
  LongShotDeadlineExtended: {
    curseId: CURSE,
    from: at,
    to: at,
    extendBy: seconds(60),
  },
  CurseAreaBanned: {
    curseId: CURSE,
    questionId: "q1",
    center: { lat: 46.9, lon: 7.9 },
  },
  CurseHomeAddressShared: { curseId: CURSE, address: "Seekerstrasse 1" },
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
};
export const RUN = "run_1" as Id<"Run">;
