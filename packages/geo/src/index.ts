// @jetlag/geo: geodesic distance, exact unit lengths, spatial indexes, the
// map bundle reader, readers of the layer, street and DEM files
// (`files/`), the location fix rule, answer computation (radar,
// thermometer, matching, measuring, tentacles), curse conditions with the
// transit, zone and end-game classifiers, and the seekers' elimination engine
// (`elimination/`, takes public inputs only).
// The map artifact contract is in `@jetlag/geo/format`.
export {
  boxesAround,
  compareStableIds,
  type DegreeBox,
  geodesicDistanceCm,
  geodesicDistanceM,
  isLonLat,
  type LonLat,
  QUANTIZATION,
  quantize,
  quantizeDeg,
  roundToCm,
} from "./geodesic.ts";
export {
  lengthToCm,
  lengthToCmExact,
  lengthToMetres,
  lengthToTenthMm,
  pairedToCm,
  pairedToMetres,
} from "./units.ts";
export {
  ClipArea,
  type ClipAreaInput,
  type ClipPolygon,
  type ClipPosition,
  type ClipShape,
  LINE_TOLERANCE_M,
  polygonsAreaM2,
  type StationPlace,
} from "./clip.ts";
export {
  type Coords,
  distanceToPolylineM,
  distanceToSegmentM,
  type LineHit,
  nearestOnPolyline,
  nearestOnSegment,
  PreparedPolygon,
} from "./shapes.ts";
export {
  type LineInput,
  type LineMatch,
  type PointHit,
  PointIndex,
  PolygonIndex,
  type PolygonInput,
  SegmentIndex,
} from "./indexes.ts";
export {
  Fix,
  FIX_MAX_ACCURACY,
  FIX_MAX_AGE,
  type FixUnusableReason,
  type FixUsability,
  fixUsability,
  isFixUsable,
} from "./fix.ts";
export {
  BundleReadError,
  type BundleReadErrorCode,
  parseBundleJson,
  readBundle,
} from "./reader.ts";
export {
  BORDER_ID,
  buildMapIndex,
  type LineView,
  type MapIndex,
  type NearestFeature,
  type NearFeature,
  type PatternView,
  type PointCategorySet,
  StationFeatureIndex,
  type StationSet,
  unpackToDegrees,
} from "./map-index.ts";
export {
  ADMIN_MATCHING_IDS,
  type AdminMatchingId,
  type AnswerExplanation,
  type AnswerInput,
  type AnswerMap,
  type AnswerResult,
  type AnswerValue,
  BOUNDARY_TOLERANCE_M,
  computeAnswer,
  type Dem,
  type DivisionFact,
  type FeatureRef,
  type LandmassFact,
  type LayerFeature,
  MATCHING_POINT_CATEGORY,
  type MatchingPointId,
  MEASURING_AREA_LAYER,
  MEASURING_LINE_LAYER,
  MEASURING_POINT_CATEGORY,
  type MeasuringId,
  type NearestFact,
  type PatternStopFact,
  prepareAnswerMap,
  type PreparedMap,
  RADAR_FIXED_IDS,
  type RadarFixedId,
  type SeekerPoint,
  type StationFact,
  type StreetFact,
  type StreetWay,
  TENTACLE_IDS,
  TENTACLE_METRO_ID,
  TENTACLE_POINT_CATEGORY,
  type TentacleId,
  THERMOMETER_IDS,
  type ThermometerId,
} from "./answer/index.ts";

export * from "./conditions/index.ts";
export * from "./files/index.ts";
export {
  type AskedQuestion,
  type Constraint,
  type ConstraintSpec,
  createEliminationClient,
  createEliminationHost,
  type EliminatedStation,
  type EliminationClient,
  EliminationEngine,
  type EliminationHost,
  type EliminationInput,
  type EliminationMap,
  type EliminationReason,
  type EliminationResult,
  type HostOptions,
  type MaskResult,
  type MultiPolygon,
  type PolygonRings,
  type SkipReason,
  type WorkerLike,
  type WorkerMapData,
  type WorkerRequest,
  type WorkerResponse,
} from "./elimination/index.ts";
export * from "./port/index.ts";
