// What everyone outside the hider team can read of each event, field by field
// (TEST-02). This is the reviewed list: the canary test finds the fields again
// by changing them one at a time (`leaves.ts`) and fails if the two differ.
//
// A field here is visible to a seeker or a spectator: its value is in their
// copy of the event, or it decides what their copy is. So a new field on a
// public event, or a field that a redaction starts to let through, fails the
// test until someone reads it and adds it here on purpose.
//
// `base` is the event as projected with no reveal. The other keys list what
// comes in addition once that D6 reveal holds. An empty `base` means seekers
// get nothing of the payload (the event may not exist for them, or only as a
// redacted shell). Reveals the event itself triggers (`move_original_station`,
// `time_trap`, `long_shot_correct_guess`) are part of `base`.
//
// Public by design, and worth knowing when you read it:
//   - `RunPlanningStarted.startLocation` is the previous run's hiding spot
//     (01 §2.4).
//   - `MoveStarted.originalStation` is the station the hiders leave (D6).
//   - `RandomizeRollRequested.pool` is the pool the seekers roll over.
//   - `PowerupPlayed.isPublic` and `DuplicatePlayed.isPublic` decide whether
//     seekers get the event at all (a silent play stays hidden).
import type { GameEvent } from "@jetlag/rules";

export interface OutsideView {
  base: readonly string[];
  end_of_run?: readonly string[];
  untethered_spirit?: readonly string[];
  end_of_game?: readonly string[];
  /** Read by the seeker side in every state, but not by spectators. */
  seeker_only?: readonly string[];
}

export const OUTSIDE_VIEW: { [K in GameEvent["type"]]: OutsideView } = {
  GameStarted: {
    base: [
      "hidingOrder[0]",
      "hidingOrder[1]",
      "rngSeedCommitment",
      "plannedEndAt",
    ],
  },
  HiderTeamAssigned: { base: ["teamId"] },
  MemberLeft: { base: ["membershipId"] },
  GamePaused: { base: ["pauseId", "reason", "note"] },
  ResumePositionPinned: { base: [] },
  GameResumeApproved: { base: ["pauseId", "membershipId", "side"] },
  GameResumeForced: { base: ["pauseId", "hostId", "notApproved[0]"] },
  GameResumed: { base: ["pauseId", "via"] },
  PlayerBackAtPosition: { base: ["membershipId"] },
  GameDayEnded: { base: ["dayIndex", "trigger"] },
  GameDayStartCheckOpened: { base: ["dayIndex"] },
  GameDayStartConfirmed: { base: ["dayIndex", "membershipId", "teamId"] },
  GameDayStarted: { base: ["dayIndex", "startedBy", "plannedEndAt"] },
  HardOutReached: { base: ["runPolicy"] },
  GameEnded: { base: ["reason"] },
  GameAbandoned: { base: [] },
  RunPlanningStarted: {
    base: [
      "runIndex",
      "rotation",
      "hiderTeamId",
      "startLocation.lat",
      "startLocation.lon",
      "planningLimit",
    ],
  },
  HidingPeriodStarted: { base: ["duration", "trigger"] },
  HiderStationDeclared: {
    base: [],
    end_of_run: [
      "stationId",
      "declaredBy",
      "farFromAnchor",
      "auditFlagged",
      "anchorDistanceMeters",
    ],
  },
  LocationAnchorChanged: { base: [], end_of_run: ["membershipId"] },
  HidingPeriodEnded: { base: [] },
  TestHidingSkipped: { base: ["scheduledEndAt"] },
  ZoneChanged: {
    base: ["validFrom", "radiusFactor", "cause"],
    end_of_run: [
      "stationId",
      "center.lat",
      "center.lon",
      "baseRadius.imperial.unit",
      "baseRadius.imperial.value",
      "baseRadius.metric.unit",
      "baseRadius.metric.value",
    ],
  },
  EndGameDetected: { base: [], end_of_run: ["seekerId", "offTransitFor"] },
  EndGameStarted: {
    base: [],
    end_of_run: ["source", "hidingSpot.lat", "hidingSpot.lon"],
  },
  HidingSpotCorrected: {
    base: [],
    end_of_run: ["from.lat", "from.lon", "to.lat", "to.lon", "distanceMeters"],
  },
  EndGameAnnounced: { base: [] },
  HiderFoundClaimed: { base: ["claimantId", "claimantSide"] },
  HiderFoundConfirmed: { base: ["confirmedBy", "via"] },
  HiderFoundDisputed: { base: ["disputedBy"] },
  ClaimDeadlineExtended: { base: ["from", "to", "extendBy"] },
  RunHardOutSettled: { base: ["stoppedAt"] },
  RunSniped: { base: ["curseId", "by", "stoppedAt"] },
  RunScored: {
    base: [
      "version",
      "score.hiderClock",
      "score.seventhSeal",
      "score.base",
      "score.awards",
      "score.computedAt",
      "score.finalizedAt",
    ],
    end_of_run: [
      "score.handFixed",
      "score.handPct",
      "score.duplicate",
      "score.tinyMultiplier",
      "score.handBonus",
      "score.total",
    ],
  },
  RunAborted: { base: ["reason"] },
  RunRevealed: { base: [] },
  DeckShuffled: { base: [], end_of_game: ["order[0].id", "order[0].defId"] },
  DiscardPileReshuffled: { base: [] },
  DrawPileReshuffled: {
    base: [],
    end_of_game: ["order[0].id", "order[0].defId", "cause"],
  },
  // The count is public; which cards left the run is not.
  CardsRemovedFromRun: {
    base: ["count"],
    end_of_run: ["cardIds[0]", "cause"],
  },
  DeckReorderOpened: {
    base: [],
    end_of_run: ["curseId", "cards[0].id", "cards[0].defId"],
  },
  DeckReordered: { base: [], end_of_run: ["curseId", "order[0]"] },
  DeckSearchOpened: {
    base: [],
    end_of_run: ["curseId", "picks", "cards[0].id", "cards[0].defId"],
  },
  DeckSearched: {
    base: ["handSize"],
    end_of_run: ["curseId", "picked[0]", "lapsed"],
  },
  RewardPlanned: {
    base: [],
    end_of_run: ["questionId", "skipped", "chaliceConsumed"],
  },
  DrawQueued: {
    base: [],
    end_of_run: [
      "draw.source.kind",
      "draw.source.cardId",
      "draw.draw",
      "draw.keep",
      "draw.sequenceIndex",
      "draw.sequenceLength",
      "draw.pickWindow",
    ],
  },
  DrawOfferCreated: {
    base: [],
    end_of_run: [
      "offerId",
      "source.kind",
      "source.cardId",
      "revealed[0].id",
      "revealed[0].defId",
      "keep",
      "sequenceIndex",
      "sequenceLength",
      "pickBy",
    ],
  },
  DrawOfferResolved: {
    base: ["handSize"],
    end_of_run: ["offerId", "kept[0]", "auto"],
  },
  CardsDrawnDirect: {
    base: ["handSize"],
    end_of_run: [
      "source.kind",
      "source.cardId",
      "cards[0].id",
      "cards[0].defId",
      "sequenceIndex",
      "sequenceLength",
    ],
  },
  CardsDiscarded: {
    base: ["handSize"],
    end_of_run: ["cardIds[0]", "reason", "to"],
  },
  HandLimitChanged: { base: [], end_of_run: ["delta", "unlimited", "cause"] },
  RewardModifierChanged: { base: [], end_of_run: ["modifier"] },
  PickWindowExtended: { base: [], end_of_run: ["from", "to", "extendBy"] },
  WatchRegistered: { base: ["watchId", "failure", "award", "defId"] },
  SettlementPromptAnswered: { base: ["watchId", "answeredBy", "failed"] },
  BonusAwarded: { base: ["awardId", "source.kind", "amount"] },
  DuplicateAssigned: {
    base: [],
    end_of_run: ["duplicateCardId", "copiesCardId"],
  },
  SettlementWindowExtended: { base: ["from", "to", "extendBy"] },
  RunScoreFinalized: { base: ["version"] },
  ThermometerStarted: {
    base: [
      "catalogId",
      "startFix.lat",
      "startFix.lon",
      "startFix.accuracyM",
      "startFix.fixAt",
      "startManual",
      "startedBy",
      "reopenedFrom",
    ],
  },
  ThermometerCancelled: { base: [] },
  QuestionAsked: {
    base: [
      "questionId",
      "catalogId",
      "category",
      "answerSource",
      "askedBy",
      "askLocation.lat",
      "askLocation.lon",
      "askLocation.accuracyM",
      "askLocation.fixAt",
      "askLocationManual",
      "customRadius",
      "thermometer",
      "routePattern",
      "transitOverride",
      "repetition",
      "replacedQuestionId",
      "tricksterWindow",
      "deadline",
    ],
  },
  QuestionAutoResolved: { base: ["questionId", "outcome"] },
  AnswerComputed: {
    base: [],
    end_of_run: [
      "questionId",
      "computationId",
      "status",
      "hiderFix.lat",
      "hiderFix.lon",
      "hiderFix.accuracyM",
      "hiderFix.fixAt",
      "answer.kind",
      "borderline",
      "trace.note",
    ],
  },
  QuestionVetoed: { base: ["questionId"], end_of_run: ["cardId"] },
  QuestionRandomized: {
    base: ["questionId", "replacementId", "via", "pick", "poolSize", "roll"],
    end_of_run: ["cardId"],
  },
  QuestionDeadlinePassed: { base: ["questionId"] },
  DeadlineReminderDue: { base: [], end_of_run: ["questionId", "offset"] },
  QuestionAnswered: {
    base: [
      "questionId",
      "answer.kind",
      "publicProvenance",
      "late",
      "receivedAt",
      "overdueSince",
    ],
  },
  QuestionAnswerProvenance: {
    base: [],
    end_of_run: [
      "questionId",
      "provenance",
      "computationId",
      "answerFix.lat",
      "answerFix.lon",
      "answerFix.accuracyM",
      "answerFix.fixAt",
      "clientAnswerDiffered",
      "computedAnswer.kind",
      "tricksterInstance",
      "sentBy",
      "clientCreatedAt",
    ],
  },
  AssertedAnswerChecked: {
    base: [],
    end_of_run: ["questionId", "asserted.kind", "computed.kind", "matches"],
  },
  QuestionRewardEarned: {
    base: ["questionId"],
    end_of_run: [
      "category",
      "repetition",
      "steps[0].draw",
      "steps[0].keep",
      "soothsayerFactor",
      "chaliceBonusDraw",
    ],
  },
  QuestionClosed: { base: ["questionId"] },
  QuestionDeadlinesExtended: {
    base: ["from", "to", "extendBy", "questionIds[0]"],
  },
  CurseCastingStarted: {
    base: [],
    end_of_run: [
      "castId",
      "cardId",
      "defId",
      "startedAt",
      "mustCastImmediately",
    ],
  },
  CurseCastingAbandoned: { base: [], end_of_run: ["castId"] },
  CurseConditionsEvaluated: {
    base: [],
    end_of_run: [
      "curseId",
      "cardId",
      "defId",
      "results[0].conditionId",
      "results[0].level",
      "results[0].outcome",
      "results[0].evaluatedAt",
      "results[0].report.check",
      "results[0].report.pass",
      "results[0].report.facts.hiderStation",
      "results[0].report.facts.lat",
    ],
  },
  CurseCostFailed: { base: [], end_of_run: ["cardId", "defId"] },
  CurseFizzled: { base: [], end_of_run: ["cardId", "defId", "face", "source"] },
  CurseCast: {
    base: [
      "curseId",
      "cardId",
      "defId",
      "cost.record",
      "cost.dice",
      "cost.costTimer",
      "serverDie",
      "forfeit",
      "gate",
      "timed",
      "constraint",
      "autoClear",
      "watch",
      "persistent",
      "subgame",
      "special",
    ],
  },
  CurseDwellStarted: { base: ["curseId", "by"] },
  CurseClearClaimed: { base: ["curseId", "attemptId", "by"] },
  CurseClearConfirmed: { base: ["curseId", "attemptId", "via", "confirmedBy"] },
  CurseClearDisputed: { base: ["curseId", "attemptId", "by"] },
  CurseClaimDeadlineExtended: { base: ["curseId", "from", "to", "extendBy"] },
  CurseCooldownStarted: { base: ["curseId", "key", "duration"] },
  CurseConstraintSatisfied: { base: ["curseId", "by"] },
  CurseCounterDecremented: { base: ["curseId", "remaining", "questionId"] },
  CurseRewardForfeitUsed: { base: ["curseId"], end_of_run: ["questionId"] },
  CurseWatchTriggered: { base: ["curseId", "failure", "by", "triggers"] },
  CurseExpired: { base: ["curseId"] },
  CurseEnded: { base: ["curseId", "reason"] },
  // Time Traps (RULES-11a): the trapped station and its value are public by
  // design (01 §9).
  TimeTrapPlaced: {
    base: ["trapId", "stationId", "placedAtHiderClock", "interval", "step"],
  },
  TimeTrapTriggered: {
    base: ["trapId", "stationId", "value", "passedAt", "by", "override"],
  },
  CurseHangmanLossLogged: { base: ["curseId", "by", "losses"] },
  // The curse events below are public by their visibility rule (RULES-10b):
  // everything in the payload is shown to the seekers, who are the ones
  // rolling and mapping.
  CurseSpottyMappingSet: {
    base: [
      "curseId",
      "mapping[0]",
      "mapping[1]",
      "mapping[2]",
      "mapping[3]",
      "mapping[4]",
      "by",
    ],
  },
  CurseCategoryRolled: {
    base: ["curseId", "face", "category", "source", "serverDice", "by"],
  },
  CurseForcedActionDone: { base: ["curseId", "by"] },
  PowerupPlayed: { base: ["isPublic"], end_of_run: ["cardId", "defId"] },
  DuplicatePlayed: {
    base: ["isPublic"],
    end_of_run: ["cardId", "copiedCardId", "copiedDefId"],
  },
  MoveStarted: { base: ["originalStation", "duration"] },
  MoveStationDeclared: {
    base: [],
    end_of_run: [
      "stationId",
      "declaredBy",
      "farFromAnchor",
      "auditFlagged",
      "anchorDistanceMeters",
    ],
  },
  MoveEnded: { base: ["endedAt"] },
  RandomizeRollRequested: {
    base: ["questionId", "pool[0]", "pool[1]"],
    end_of_run: [
      "cardId",
      "hiderFix.lat",
      "hiderFix.lon",
      "hiderFix.accuracyM",
      "hiderFix.fixAt",
    ],
  },
  RandomizeRadiusRequested: {
    base: ["questionId", "pick", "roll"],
    end_of_run: [
      "cardId",
      "hiderFix.lat",
      "hiderFix.lon",
      "hiderFix.accuracyM",
      "hiderFix.fixAt",
    ],
  },
  // Expansion curses (RULES-11b).
  // The die and the window count are public: the question was or was not
  // vetoed in front of everyone.
  CurseWindowAdvanced: {
    base: ["curseId", "questionId", "remaining", "roll.face", "roll.effect"],
  },
  // The lie, the Gilded question and the prediction are hider secrets.
  TricksterLieUsed: { base: [], end_of_run: ["curseId", "questionId"] },
  CurseSecretChosen: { base: [], end_of_run: ["curseId", "catalogId"] },
  // The seekers asked that question themselves, and it is removed for the run.
  CurseTrapTriggered: { base: ["curseId", "questionId", "catalogId"] },
  SoothsayerPredicted: { base: [], end_of_run: ["curseId", "catalogId"] },
  SoothsayerResolved: {
    base: [],
    end_of_run: ["curseId", "questionId", "predicted", "actual", "hit"],
  },
  TrackerReversed: { base: ["curseId"] },
  // The seekers know their own guess and the verdict. A correct guess shows
  // the station (D6 `long_shot_correct_guess`), which this sample does not
  // reach: its outcome is a timeout.
  LongShotResolved: {
    base: ["curseId", "outcome", "by", "guess", "freeze"],
  },
  LongShotDeadlineExtended: { base: ["curseId", "from", "to", "extendBy"] },
  // The photo, the verdict and the deadline move are in front of everyone.
  SniperPhotoSubmitted: {
    base: [
      "curseId",
      "by",
      "capturedAt",
      "evidence[0].kind",
      "evidence[0].ref",
    ],
  },
  SniperResolved: { base: ["curseId", "outcome", "by"] },
  SniperDeadlineExtended: {
    base: ["curseId", "target", "from", "to", "extendBy"],
  },
  // The zones are public: the seekers must know where they cannot ask.
  CurseAreaBanned: {
    base: ["curseId", "questionId", "center.lat", "center.lon"],
  },
  // Post Office: the address goes to the seeker side on purpose, and to
  // nobody else (not spectators, not the hider team's own stream).
  CurseHomeAddressShared: { base: [], seeker_only: ["curseId", "address"] },
  // Corrections (RULES-13). A hider-team correction is a bare notice outside
  // the hider team until the run is revealed.
  CorrectionProposed: {
    base: ["correctionId", "scope", "approvalPolicy", "disputeId"],
    end_of_run: [
      "kind",
      "proposedBy",
      "runId",
      "targetSeqs[0]",
      "targetSeqs[1]",
      "replacements[0].type",
      "replacements[0].payload.stationId",
      "replacements[0].payload.center.lat",
      "replacements[0].payload.center.lon",
      "replacements[0].visibility",
      "reason",
    ],
  },
  CorrectionApproved: { base: ["correctionId", "by", "via"] },
  CorrectionRejected: { base: ["correctionId", "by"] },
  CorrectionExpired: { base: ["correctionId", "because"] },
  CorrectionApplied: {
    base: ["correctionId", "scope", "via", "disputeId"],
    end_of_run: ["kind", "targetSeqs[0]", "targetSeqs[1]"],
  },
  ClockAdjusted: { base: ["correctionId", "runId", "delta"] },
  DisputeOpened: {
    base: [
      "disputeId",
      "subject.kind",
      "subject.id",
      "openedBy",
      "evidenceSeqs[0]",
      "pauseRequested",
    ],
  },
  DisputeResolved: { base: ["disputeId", "outcome", "correctionId"] },
  // Feed and chat (SRV-11). The sample is a message of the hider team's own
  // chat: the event names its `recipients`, so only those members' own streams
  // carry it, and seekers and spectators get nothing, not even a redacted
  // shell. A message in Everyone is public by design (its recipients are
  // `null`); `server/src/feed/feed.test.ts` checks both cases through HTTP and
  // sockets. The read and played markers go to the member's own stream, and a
  // played marker also to a sender on the same side.
  MessagePosted: { base: [] },
  MessageEdited: { base: [] },
  MessageDeleted: { base: [] },
  ReactionAdded: { base: [] },
  ReactionRemoved: { base: [] },
  ChannelRead: { base: [] },
  VoicePlayed: { base: [] },
  MediaReady: { base: [] },
};
