// @jetlag/map: the map renderer behind the design system's map components
// (04 §5.7, 02 §7). The data builders are plain TypeScript. `MapSurface` is
// the only part that touches MapLibre, and it loads MapLibre when first used.

export {
  ANNOTATION_MARKS,
  ANNOTATION_POINT_LIMITS,
  ANNOTATION_PURPOSES,
  type AnnotationData,
  annotationData,
  type AnnotationDataOptions,
  type AnnotationDraft,
  type AnnotationInput,
  type AnnotationKind,
  type AnnotationMark,
  type AnnotationPurpose,
  type AnnotationShape,
  draftData,
  freehandLine,
  pathLengthM,
  type ScreenPoint,
  simplifyIndexes,
} from "./annotations.ts";
export {
  defaultVisible,
  LAYER_GROUP_IDS,
  type LayerAvailability,
  type LayerGroup,
  type LayerGroupId,
  layerGroups,
  type LayerItem,
  layerMessageKey,
  ZONE_LAYERS,
} from "./catalog.ts";
export { bestContrast, contrast, fade, mix, withAlpha } from "./colour.ts";
export {
  boundsAround,
  circlePolygon,
  northOf,
  outsideMask,
} from "./geometry.ts";
export type { PointCategoryKey, TransitMode } from "@jetlag/geo/format";
export { TRANSIT_MODES } from "@jetlag/geo/format";
export {
  areaShare,
  containsPoint,
  DIAGRAM_OUTCOMES,
  type DiagramLine,
  type DiagramLineKind,
  type DiagramOutcome,
  type DiagramPoint,
  type DiagramPointKind,
  type DiagramRegion,
  type DiagramSite,
  divisionGeometry,
  labelPoint,
  measuringGeometry,
  type MultiPoly,
  QUESTION_CATEGORIES,
  type QuestionCategory,
  type QuestionGeometry,
  type QuestionVariant,
  radarGeometry,
  tentacleGeometry,
  thermometerGeometry,
  voronoiGeometry,
} from "./diagram.ts";
export {
  areaM2,
  BORDER_PART_MODES,
  type BorderPart,
  type BorderPartMode,
  borderResult,
  edgeMidpoint,
  EDITOR_STATION_STATES,
  type EditorData,
  editorData,
  type EditorInput,
  type EditorStation,
  type EditorStationState,
  EMPTY_EDITOR,
  insertVertex,
  MIN_RING_POINTS,
  moveVertex,
  partsBounds,
  partsOf,
  removeVertex,
} from "./editor.ts";
export { imageNames } from "./images.ts";
export {
  DIAGRAM_LABELS,
  type DiagramLabel,
  type HiderOverlay,
  type OverlayData,
  overlayData,
  type OverlayMode,
  QUESTION_LAYER,
  type QuestionOverlay,
  regionLabel,
  type SeekerOverlay,
  shownInMode,
  singleArea,
} from "./overlays.ts";
export {
  DIVISION_LAYER_IDS,
  DIVISION_LEVELS,
  type DivisionLevel,
  type MapLayerId,
  MODE_STYLES,
  type ModeStyle,
  modeStyle,
  OVERLAY_LAYER_IDS,
  PLAYER_LAYER_IDS,
  POI_LAYER_IDS,
  ZONE_LAYER_IDS,
} from "./layers.ts";
export {
  type LegendEntry,
  type LegendInput,
  type LegendSection,
  legendSections,
  type LegendSymbol,
} from "./legend.ts";
export {
  basemapFlavor,
  type MapFonts,
  type MapPalette,
  mapPalette,
  type MapTheme,
} from "./palette.ts";
export {
  type PlayerData,
  playerData,
  type PlayerGroup,
  playerIconName,
  type PlayerInput,
  type PlayerOptions,
  type PlayerRole,
} from "./players.ts";
export { type HiderPrivate, hiderPrivate } from "./private.ts";
export {
  type DistanceOrigin,
  distanceOrigin,
  type FeatureDetails,
  featureDetails,
  type PlaceDetails,
  type StationDetails,
} from "./details.ts";
export {
  buildScene,
  type MapScene,
  type Position,
  type SceneLayers,
  type SceneLine,
  STATION_STATES,
  type StationState,
  withStationStates,
} from "./scene.ts";
export {
  cone,
  disc,
  GLYPH_BOX,
  hexagon,
  PIN_PATH,
  POI_CATEGORY_KEYS,
  POI_GLYPHS,
  SHAPE_BOX,
  squircle,
  star,
} from "./shapes.ts";
export {
  ageMinutes,
  defaultThresholds,
  fixAge,
  STALENESS_TIERS,
  type StalenessThresholds,
  type StalenessTier,
  stalenessTier,
  TIER_OPACITY,
} from "./staleness.ts";
export {
  type BasemapSource,
  buildStyle,
  mapFontFamily,
  type StyleOptions,
} from "./style.ts";
export {
  type Bbox,
  type BenchmarkResult,
  bytesSource,
  type CameraPadding,
  type CameraState,
  type CameraTarget,
  CONTROLS_CLEAR_PADDING,
  FIT_PADDING,
  type HitTarget,
  type MapHit,
  MapSurface,
  type MapSurfaceOptions,
  MAX_ZOOM,
  MIN_ZOOM,
  type PaddingSides,
  softwareGl,
  type SurfaceLabels,
  type SurfaceListener,
  type SurfacePointer,
} from "./surface.ts";
export {
  type HiderZone,
  type RevealedZone,
  ZONE_VARIANTS,
  type ZoneData,
  zoneData,
  type ZoneInput,
  zoneLayerId,
  type ZoneVariant,
} from "./zones.ts";
