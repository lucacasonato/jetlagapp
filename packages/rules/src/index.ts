export type {
  BySize,
  DurationBySize,
  ImperialLength,
  ImperialSpeed,
  Length,
  MetricLength,
  MetricSpeed,
  PairedLength,
  PairedLengthBySize,
  PairedSpeed,
  Size,
  UnitSystem,
} from "./units.ts";
export {
  cm,
  forSize,
  ft,
  inch,
  km,
  kmh,
  lengthIn,
  m,
  mi,
  mph,
  SIZES,
  speedIn,
} from "./units.ts";
export {
  BASE_HAND_LIMIT,
  BETWEEN_RUN_PLANNING_MAX,
  FOUND_DISTANCE,
  HIDING_PERIOD,
  HIDING_SPOT_MAX_PATH_DISTANCE,
  HIDING_ZONE_RADIUS,
  MOVE_WINDOW,
  PHOTO_QUESTION_DEADLINE,
  QUESTION_CATEGORY_COUNT,
  RECOMMENDED_REST_PERIOD,
  STANDARD_QUESTION_DEADLINE,
} from "./constants.ts";
export {
  commitSeed,
  newSeed,
  Rng,
  RngStream,
  SEED_LENGTH,
  seedFromHex,
  seedToHex,
  verifyReveal,
} from "./rng.ts";
export type { Seed, SeedCommitment } from "./rng.ts";
export { accept, earliestDeadline, reject, replay, step } from "./harness.ts";
export type {
  ClockTick,
  Deadline,
  DecideContext,
  Decision,
  DomainEvent,
  EventActor,
  EventDraft,
  Id,
  Intent,
  Machine,
  Rejection,
  StepResult,
  Visibility,
} from "./harness.ts";
export { Simulation } from "./simulation.ts";
export {
  createVisibility,
  defineVisibility,
  mergeRules,
  NO_REVEALS,
  pick,
} from "./visibility.ts";
export type {
  EventVisibility,
  PayloadOf,
  ProjectedEvent,
  ProjectedView,
  Projection,
  Reveal,
  RevealKind,
  RevealState,
  Viewer,
  ViewerClass,
  VisibilityRule,
  VisibilityRules,
} from "./visibility.ts";
export { gameVisibility } from "./events.ts";
export type { GameEvent } from "./events.ts";
export {
  CATEGORIES,
  getCategory,
  getQuestion,
  MAP_LAYER_IDS,
  questionDeadline,
  QUESTIONS,
  questionsForSize,
  rewardSteps,
} from "./catalog/questions.ts";
export type {
  AnswerKind,
  CategoryDef,
  ComputationSpec,
  MapLayerId,
  QuestionCategory,
  QuestionDef,
  QuestionDefId,
  QuestionGroup,
  QuestionMeasure,
  QuestionPrecondition,
  QuestionReward,
  SeekerInputSpec,
} from "./catalog/questions.ts";
export type {
  CardDef,
  CardDefId,
  CardKind,
  CardSet,
  CastingCost,
  CatalogValue,
  CatalogValueRef,
  CheckKind,
  ClearSpec,
  ConditionParams,
  EffectSpec,
  EvidenceKind,
  PlayRule,
  RemovalAdviceId,
} from "./catalog/card-schema.ts";
export { resolveCatalogRef } from "./catalog/card-schema.ts";
export {
  BASE_CARDS,
  BASE_DECK_SIZE,
  baseCard,
  MAP_LAYER,
} from "./catalog/cards.ts";
export {
  EXPANSION_CARDS,
  EXPANSION_DECK_SIZE,
  EXPANSION_MAP_LAYER,
  expansionCard,
} from "./catalog/expansion-cards.ts";
export { ALL_CARDS, cardDef } from "./catalog/all-cards.ts";
export {
  BALANCED_EXPANSION_CURSES,
  DECK_PRESET_IDS,
  PRESET_SETS,
  presetDeck,
} from "./catalog/deck-presets.ts";
export type { DeckPresetId, PresetDeck } from "./catalog/deck-presets.ts";
export {
  composeDeck,
  deckAdvisories,
  deckRatio,
  deckSize,
  defaultDeckConfig,
  expandDeck,
  LAYER_REMOVAL_ADVICE,
  MAP_DRIVEN_ADVICE,
  RATIO_TARGET,
  ratioBucket,
  removeDefs,
  setCount,
  validateDeckConfig,
} from "./catalog/deck-builder.ts";
export type {
  DeckAdvisory,
  DeckConfig,
  DeckEntry,
  DeckIssue,
  DeckRatio,
  MapDeckInput,
  RatioBucket,
} from "./catalog/deck-builder.ts";
export {
  elapsed,
  hiderClock,
  isPausedAt,
  NO_EXCLUSIONS,
  pausedBy,
  projectedEndAt,
  remaining,
  wallElapsed,
  WHAT_PAUSES_WHAT,
  withRun,
} from "./game/clocks.ts";
export type {
  ClockCondition,
  ClockTimer,
  Effect,
  Exclusions,
  HiderClockInput,
  Interval,
  RunExclusions,
  TimerKind,
} from "./game/clocks.ts";
export { gameMachine, gateGameIntent } from "./game/machine.ts";
export type { GameMachine } from "./game/machine.ts";
export { scheduleProblem, shortRests } from "./game/schedule.ts";
export {
  activePlayers,
  clockStateOf,
  currentDay,
  exclusionsOf,
  gameLifecycleVisibility,
  initialGameState,
  openPause,
  sideOf,
} from "./game/state.ts";
export type {
  ClockState,
  DayStartCheck,
  DayStartConfirmation,
  EndReason,
  GameConfig,
  GameDayRecord,
  GameIntent,
  GameLifecycleEvent,
  GameLifecycleEventType,
  GameState,
  GameStatus,
  HardOutRunPolicy,
  MembershipId,
  PauseReason,
  PauseRecord,
  PinnedFix,
  RestRecord,
  ResumeApproval,
  ResumePosition,
  Roster,
  RosterMember,
  ScheduledGameDay,
  Side,
  TeamId,
} from "./game/state.ts";
export {
  CLAIM_AUTO_CONFIRM,
  DECLARE_STATION_GRACE,
  END_GAME_DEBOUNCE,
  HIDING_SPOT_CORRECTION_METERS,
  STATION_AUDIT_DISTANCE_METERS,
  STATION_WARN_DISTANCE_METERS,
} from "./run/constants.ts";
export {
  createPlayMachine,
  questionGate,
  runHiderClock,
} from "./run/machine.ts";
export type { PlayMachine, StationPort } from "./run/machine.ts";
export {
  activeRun,
  currentRun,
  currentZone,
  defaultRunSettings,
  initialPlayState,
  isFinal,
  openMoveWindow,
  outageGraceIntent,
  runVisibility,
  stationObligation,
} from "./run/state.ts";
export type {
  EndGameRecord,
  EndGameSource,
  FoundClaim,
  GeoPoint,
  HidingSpotCorrection,
  PlayEvent,
  PlayIntent,
  PlayStartGame,
  PlayState,
  RunEndReason,
  RunEvent,
  RunEventType,
  RunId,
  RunIntent,
  RunPhase,
  RunRecord,
  RunSettings,
  StationId,
  ZoneCause,
  ZoneVersion,
} from "./run/state.ts";
export {
  decideDeck,
  decideDeckTick,
  deckDeadline,
  deckDraft,
  evolveDeck,
  settleDeck,
} from "./deck/machine.ts";
export type { DeckDecision, DeckDraft, DeckEnv } from "./deck/machine.ts";
export { planReward } from "./deck/rewards.ts";
export type { RewardInput, RewardPlan } from "./deck/rewards.ts";
export {
  deckVisibility,
  emptyDeck,
  handLimit,
  handOverflow,
  obligations,
} from "./deck/state.ts";
export type {
  CardId,
  CardInstance,
  DeckEvent,
  DeckEventType,
  DeckIntent,
  DeckState,
  DiscardReason,
  DrawOffer,
  DrawSource,
  GrantedDrawSource,
  Obligation,
  OfferId,
  PendingDraw,
  PendingReorder,
  PendingSearch,
  RewardModifierChange,
  RewardModifiers,
  RewardSkipReason,
} from "./deck/state.ts";
export {
  computeRunScore,
  otherAwardsTotal,
  publicRunScore,
  resolveDuplicates,
  SCORE_TERMS,
  seventhSealTotal,
} from "./score/score.ts";
export type {
  AwardId,
  AwardSource,
  BonusAward,
  DuplicateAssignment,
  RunScore,
  ScoreInput,
  ScoreTerm,
} from "./score/score.ts";
export {
  emptyScoring,
  evolveScoring,
  SCORE_DISPUTE_WINDOW,
  scoringVisibility,
  SETTLEMENT_RESOLVE_WINDOW,
} from "./score/settlement.ts";
export type {
  ScoringEvent,
  ScoringEventType,
  ScoringIntent,
  ScoringState,
  SettlementWatch,
  WatchId,
} from "./score/settlement.ts";
export { rankTeams, showSeconds } from "./score/standings.ts";
export type { RunResult, Standings, TeamStanding } from "./score/standings.ts";
export { runResults, standingsOf } from "./run/cards.ts";
export type { CardsPort } from "./run/cards.ts";
export {
  ASSERTED_CHECK_WINDOW,
  FIX_MAX_ACCURACY_METERS,
  FIX_MAX_AGE,
  OVERDUE_REMINDER_INTERVAL,
  RECOMPUTE_MIN_INTERVAL,
  REMINDERS_BEFORE_DEADLINE,
} from "./questions/constants.ts";
export type {
  AskedHookResult,
  AskGateInput,
  AutoOutcomeHook,
  GeoAnswerInput,
  GeoAnswerResult,
  GeoPort,
  QuestionHooks,
  QuestionPorts,
  QuestionRewardModifiers,
} from "./questions/ports.ts";
export {
  composer,
  deadlineAt,
  disabledReason,
  isFixUsable,
  isLate,
  openQuestion,
  randomizePool,
  repetitionOf,
} from "./questions/rules.ts";
export type { ComposerEntry } from "./questions/rules.ts";
export {
  COUNTED_OUTCOMES,
  isOpen,
  QUESTION_INTENT_TYPES,
  questionVisibility,
} from "./questions/state.ts";
export type {
  AnswerComputationRecord,
  AnswerProvenance,
  AutoOutcome,
  CannotAnswerReason,
  ComputationStatus,
  ComputedAnswer,
  GeoFix,
  MediaId,
  OpenThermometer,
  PublicProvenance,
  QuestionAnswer,
  QuestionDeadline,
  QuestionEvent,
  QuestionEventType,
  QuestionId,
  QuestionIntent,
  QuestionOutcome,
  QuestionRecord,
  QuestionStatus,
  SeekerSideFacts,
  SendAnswerHow,
  SentAnswer,
  ThermometerPins,
  TransitState,
} from "./questions/state.ts";

// Curses (RULES-09).
export {
  composeHooks,
  CONSTRAINT_EVIDENCE,
  curseHooks,
} from "./curses/hooks.ts";
export { FakeConditions } from "./curses/fake-conditions.ts";
// Expansion curses (RULES-11b).
export { hiderMovesFreely, seekersFrozen } from "./curses/expansion.ts";
export type {
  CurseSpecial,
  LongShotOutcome,
  PredictionRecord,
  SniperOutcome,
  SniperPhoto,
  SpecialEvent,
} from "./curses/special.ts";
export type {
  AskConstraintOutcome,
  AskConstraintRequest,
} from "./curses/ports.ts";
export { tinyHomeBonus } from "./score/score.ts";
export { curseLocked, holdsLock, liveCurses } from "./curses/rules.ts";
export {
  CURSE_EVENT_TYPES,
  CURSE_INTENT_TYPES,
  curseVisibility,
  emptyCurses,
} from "./curses/state.ts";
export { defaultMapping, SPOTTY_DIE_SIDES } from "./curses/restrictions.ts";
export type { RestState } from "./curses/restrictions.ts";
export type {
  CastId,
  CastingRecord,
  ConditionInputs,
  ConditionLevel,
  ConditionResultKind,
  Cooldown,
  CurseAttempt,
  CurseEndReason,
  CurseEvent,
  CurseEventType,
  CurseEvidence,
  CurseId,
  CurseInstance,
  CurseIntent,
  CurseState,
  DiscardPayment,
  GateState,
  HangmanState,
  PublicCondition,
  PublicCost,
  SubgameState,
} from "./curses/state.ts";
export type {
  CurseConditionOutcome,
  CurseConditionPort,
  CurseConditionRequest,
  CurseConditionResult,
  CursePorts,
  CurseSeekerFact,
  CurseZone,
} from "./curses/ports.ts";
export {
  moveEndsAt,
  randomizeCounter,
  timeTrapValue,
} from "./powerups/engine.ts";
export type { PassThroughResult, TimeTrapPort } from "./powerups/ports.ts";
export { POWERUP_INTENT_TYPES, powerupVisibility } from "./powerups/state.ts";
export type {
  DuplicateArgs,
  MoveWindow,
  PendingRandomize,
  PowerupEvent,
  PowerupEventType,
  PowerupIntent,
  TimeTrapId,
  TimeTrapRecord,
} from "./powerups/state.ts";

// Corrections, disputes and late intents (RULES-13).
export {
  clockAdjustmentOf,
  CORRECTION_EVENT_TYPES,
  CORRECTION_INTENT_TYPES,
  correctionOf,
  correctionVisibility,
  disputeOf,
  emptyCorrections,
  HOST_OVERRIDE_AFTER,
  isSuperseded,
} from "./corrections/state.ts";
export type {
  ApprovalPolicy,
  CorrectionChange,
  CorrectionEvent,
  CorrectionEventType,
  CorrectionId,
  CorrectionIntent,
  CorrectionKind,
  CorrectionRecord,
  CorrectionScope,
  CorrectionsState,
  CorrectionStatus,
  DisputeId,
  DisputeRecord,
  DisputeStatus,
  DisputeSubject,
  DisputeSubjectKind,
  ReplacementDraft,
} from "./corrections/state.ts";
export { approvalProgress } from "./corrections/machine.ts";
export type { ApprovalProgress, CorrectionEnv } from "./corrections/machine.ts";
export { effectiveEvents, refold } from "./corrections/refold.ts";
export { CorrectingSimulation } from "./corrections/simulation.ts";
export { answerAudit, auditLog } from "./corrections/audit.ts";
export type {
  AnswerAuditRow,
  AuditEntry,
  AuditOptions,
} from "./corrections/audit.ts";
export {
  CLASS_BEHAVIOR,
  DELIVERY_NOTICE,
  deliveryOf,
  INTENT_CLASSES,
  intentClass,
  mayQueueOffline,
  newerThan,
} from "./delivery/classes.ts";
export type {
  ClassBehavior,
  Delivery,
  IntentClass,
  IntentEnvelope,
  OfflineClass,
} from "./delivery/classes.ts";
export { FIX_RULES, isFresh, judgeFix } from "./delivery/freshness.ts";
export type {
  FixRule,
  FixUse,
  FixVerdict,
  UseInstant,
  WhenStale,
} from "./delivery/freshness.ts";
export {
  chatSoftBlock,
  decideFeed,
  isEmoji,
  SOFT_BLOCK_RULES,
} from "./feed/engine.ts";
export type { SoftBlock } from "./feed/engine.ts";
export {
  EDIT_WINDOW,
  emptyFeed,
  EVERYONE,
  evolveFeedState,
  FEED_EVENT_TYPES,
  FEED_INTENT_TYPES,
  feedVisibility,
  MAX_LABEL_LENGTH,
  MAX_MEDIA_PER_MESSAGE,
  MAX_MENTIONS,
  MAX_REACTIONS_PER_MEMBER,
  MAX_REACTIONS_PER_MESSAGE,
  MAX_VOICE_DURATION,
  parseChannel,
  SEEKERS,
  teamChannel,
} from "./feed/state.ts";
export type {
  BodyKind,
  ChannelRef,
  EditedBody,
  FeedChannel,
  FeedEvent,
  FeedEventType,
  FeedIntent,
  FeedMessage,
  FeedPoint,
  FeedState,
  MediaRef,
  MessageBody,
  MessageId,
  NewBody,
  RichText,
  SoftBlockOverride,
} from "./feed/state.ts";
export {
  MAX_TEXT_LENGTH,
  parseMarkdown,
  plainText,
  serialize as serializeMarkdown,
} from "./feed/markdown.ts";
export type {
  Block,
  Inline,
  MarkdownProblem,
  MarkdownResult,
} from "./feed/markdown.ts";
