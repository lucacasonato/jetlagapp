// Curse conditions and classifiers (02 §5.4-5.6).
export {
  type ConditionCost,
  evaluateCondition,
  evaluateCurseConditions,
  EVALUATED_CONDITIONS,
  GAME_STATE_CONDITIONS,
  latestUsableSample,
  OFF_TRANSIT_CONDITIONS,
} from "./curses.ts";
export {
  classifyAt,
  classifyTransit,
  LINE_SPEED_MIN_MPS,
  TRANSIT_LINE_NEAR_M,
  TRANSIT_WINDOW,
  WALKING_SPEED_MAX_MPS,
} from "./transit.ts";
export {
  classifyInZone,
  ZONE_EDGE_MIN_MARGIN_M,
  zoneRadiusCm,
} from "./zone.ts";
export {
  detectEndGame,
  type EndGameDetection,
  type EndGameInput,
  type SeekerEndGame,
  type SeekerEndGameStatus,
} from "./endgame.ts";
export {
  detectPassThrough,
  type NextStop,
  nextStopOnPattern,
  type PassThrough,
  type PassThroughEvidence,
  PATTERN_FIT_JITTER_M,
  PATTERN_FIT_MIN_PROGRESS_M,
  PATTERN_FIT_WINDOW,
  type PatternFit,
  STATION_REACHED_M,
  suggestPatterns,
  TIME_TRAP_VISIT_M,
} from "./patterns.ts";
export {
  distanceToCountryCm,
  hasStreetLayer,
  type LayerHit,
  nearestNamedStreet,
  nearestOfLayer,
} from "./layers.ts";
export type {
  Activity,
  AssertedReason,
  ConditionMap,
  ConditionOutcome,
  ConditionResult,
  CurseContext,
  SeekerFact,
  SeekerTrack,
  StreetWay,
  TrailSample,
  TransitBasis,
  TransitClassification,
  TransitState,
  ZoneClassification,
  ZoneSpec,
  ZoneState,
} from "./types.ts";
