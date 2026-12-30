// The game's layers (02 §3.1) as MapLibre layers over the surface's sources.
// A layer id of the plan (`stations`, `pois:museum`, `players:team`...) is the
// toggle a player sees. Several ids share one GL layer where the data carries
// a `layerId` property, so the layer count stays small: visibility is a
// filter on that property, not one GL layer per id.

import type {
  ExpressionSpecification,
  FilterSpecification,
  LayerSpecification,
  SymbolLayerSpecification,
} from "maplibre-gl";
import type { PointCategoryKey } from "@jetlag/geo/format";
import { fade, mix } from "./colour.ts";
import type { DiagramOutcome } from "./diagram.ts";
import type { MapPalette } from "./palette.ts";
import { playerIconName } from "./players.ts";
import { POI_CATEGORY_KEYS } from "./shapes.ts";

export const DIVISION_LEVELS = [1, 2, 3, 4] as const;
export type DivisionLevel = (typeof DIVISION_LEVELS)[number];

export type MapLayerId =
  | "border"
  | "exclusions"
  | "stations"
  | "transitLines"
  | "metroLines"
  | `pois:${PointCategoryKey}`
  | `adminDivisions:${DivisionLevel}`
  | "questions"
  | "eliminated"
  | "candidates"
  | "players:self"
  | "players:team"
  | "players:seekers"
  | "hider:zone"
  | "hider:candidates"
  | "revealed"
  | "annotations";

export const POI_LAYER_IDS: readonly MapLayerId[] = POI_CATEGORY_KEYS.map(
  (key): MapLayerId => `pois:${key}`,
);
export const DIVISION_LAYER_IDS: readonly MapLayerId[] = DIVISION_LEVELS.map(
  (level): MapLayerId => `adminDivisions:${level}`,
);
export const PLAYER_LAYER_IDS: readonly MapLayerId[] = [
  "players:self",
  "players:team",
  "players:seekers",
];
/** The overlays a screen puts on the map from questions (DS-10b). */
export const OVERLAY_LAYER_IDS = [
  "questions",
  "eliminated",
  "candidates",
] as const satisfies readonly MapLayerId[];
export const ZONE_LAYER_IDS: readonly MapLayerId[] = [
  "hider:zone",
  "hider:candidates",
  "revealed",
];

/** Source names. */
export const SOURCES = {
  basemap: "basemap",
  border: "border",
  mask: "mask",
  exclusions: "exclusions",
  stations: "stations",
  pois: "pois",
  divisions: "divisions",
  transit: "transit",
  metro: "metro",
  players: "players",
  halos: "halos",
  zones: "zones",
  zoneLabels: "zone-labels",
  eliminated: "eliminated",
  candidates: "candidates",
  qAreas: "q-areas",
  qLines: "q-lines",
  qPoints: "q-points",
  qLabels: "q-labels",
  annAreas: "ann-areas",
  annLines: "ann-lines",
  annPoints: "ann-points",
  annDraft: "ann-draft",
  edAreas: "ed-areas",
  edEdges: "ed-edges",
  edHandles: "ed-handles",
  edStations: "ed-stations",
} as const;

/** GL layer ids the surface switches by id. Basemap layers have their own. */
export const GL = {
  mask: "overlay-mask",
  exclusionsFill: "overlay-exclusions-fill",
  exclusionsLine: "overlay-exclusions-line",
  borderCasing: "overlay-border-casing",
  borderLine: "overlay-border-line",
  transitCasing: "overlay-transit-casing",
  transitLine: "overlay-transit-line",
  transitLabel: "overlay-transit-label",
  metroCasing: "overlay-metro-casing",
  metroLine: "overlay-metro-line",
  metroLabel: "overlay-metro-label",
  eliminatedFill: "overlay-eliminated-fill",
  eliminatedHatch: "overlay-eliminated-hatch",
  candidatesCasing: "overlay-candidates-casing",
  candidatesLine: "overlay-candidates-line",
  qFill: "overlay-q-fill",
  qNo: "overlay-q-no",
  qHotter: "overlay-q-hotter",
  qColder: "overlay-q-colder",
  qOutline: "overlay-q-outline",
  qLinesCasing: "overlay-q-lines-casing",
  qLines: "overlay-q-lines",
  qFeatures: "overlay-q-features",
  qFeatureNames: "overlay-q-feature-names",
  qStars: "overlay-q-stars",
  qHider: "overlay-q-hider",
  qLabels: "overlay-q-labels",
  qLabelsBelow: "overlay-q-labels-below",
  zonesFill: "overlay-zones-fill",
  zonesLine: "overlay-zones-line",
  zonesLabel: "overlay-zones-label",
  poiHighlight: "overlay-poi-highlight",
  pois: "overlay-pois",
  poiLabels: "overlay-poi-labels",
  stationHighlight: "overlay-station-highlight",
  stations: "overlay-stations",
  stationLabels: "overlay-station-labels",
  halosFill: "overlay-halos-fill",
  halosLine: "overlay-halos-line",
  cones: "overlay-player-cones",
  players: "overlay-players",
  ages: "overlay-player-ages",
  annAreaFill: "overlay-ann-area-fill",
  annAreaHatch: "overlay-ann-area-hatch",
  annGlowArea: "overlay-ann-glow-area",
  annGlowLine: "overlay-ann-glow-line",
  annAreaCasing: "overlay-ann-area-casing",
  annAreaEdge: "overlay-ann-area-edge",
  annAreaEdgeDashed: "overlay-ann-area-edge-dashed",
  annLineCasing: "overlay-ann-line-casing",
  annLine: "overlay-ann-line",
  annGlowPoint: "overlay-ann-glow-point",
  annGlowPin: "overlay-ann-glow-pin",
  annMarks: "overlay-ann-marks",
  annPins: "overlay-ann-pins",
  annLabels: "overlay-ann-labels",
  draftFill: "overlay-draft-fill",
  draftLine: "overlay-draft-line",
  draftVertices: "overlay-draft-vertices",
  draftTotal: "overlay-draft-total",
  edResultFill: "overlay-ed-result-fill",
  edSubtractFill: "overlay-ed-subtract-fill",
  edPreviewFill: "overlay-ed-preview-fill",
  edDrawingFill: "overlay-ed-drawing-fill",
  edCasing: "overlay-ed-casing",
  edGlow: "overlay-ed-glow",
  edPartEdge: "overlay-ed-part-edge",
  edResultEdge: "overlay-ed-result-edge",
  edSubtractEdge: "overlay-ed-subtract-edge",
  edPreviewEdge: "overlay-ed-preview-edge",
  edDrawingEdge: "overlay-ed-drawing-edge",
  edMidpoints: "overlay-ed-midpoints",
  edVertices: "overlay-ed-vertices",
  edStationRings: "overlay-ed-station-rings",
  edStations: "overlay-ed-stations",
  edStationLabels: "overlay-ed-station-labels",
} as const;

export const divisionLine = (level: DivisionLevel) =>
  `overlay-divisions-line-${level}`;
export const divisionLabel = (level: DivisionLevel) =>
  `overlay-divisions-label-${level}`;

/** `["in", layerId, [...ids]]` over the `layerId` property. */
export function layerFilter(ids: readonly string[]): ExpressionSpecification {
  return ["in", ["get", "layerId"], ["literal", [...ids]]];
}

/** How a transit mode is drawn. The dash and width carry the mode without colour. */
export interface ModeStyle {
  readonly width: number;
  readonly dash: readonly number[] | undefined;
}

export const MODE_STYLES: Readonly<Record<string, ModeStyle>> = {
  rail: { width: 2.5, dash: undefined },
  metro: { width: 3, dash: undefined },
  light_rail: { width: 2, dash: undefined },
  tram: { width: 1.75, dash: undefined },
  monorail: { width: 2, dash: [4, 1.5] },
  funicular: { width: 2, dash: [1, 1.5] },
  bus: { width: 1.5, dash: [2.5, 1.5] },
  ferry: { width: 1.75, dash: [0.4, 2.2] },
};

const MODE_FALLBACK: ModeStyle = { width: 2, dash: undefined };

/** How a mode is drawn; modes the map does not know get a plain line. */
export function modeStyle(mode: string): ModeStyle {
  return MODE_STYLES[mode] ?? MODE_FALLBACK;
}

/**
 * How wide a transit line is drawn, by zoom: `[zoom, factor, casing]`. The
 * line is the mode's width times `factor`; its casing (in the ground colour)
 * is that plus `casing`.
 */
export const TRANSIT_WIDTH_STOPS:
  readonly (readonly [number, number, number])[] = [
    [9, 0.35, 1],
    [13, 0.7, 2],
    [16, 1.2, 2.5],
  ];

/** Modes whose lines end square: the others have round ends. */
export const BUTT_CAP_MODES: readonly string[] = [
  "bus",
  "ferry",
  "monorail",
  "funicular",
];

/** Line opacity of transit lines: a touch of the ground calms the colours. */
export const TRANSIT_LINE_OPACITY = 0.85;

/** How a transit line of `mode` looks on the map at `zoom` (one of the stops). */
export interface TransitLineLook {
  readonly width: number;
  readonly casingWidth: number;
  readonly cap: "round" | "butt";
  readonly opacity: number;
}

/**
 * The look of a transit line, from the same numbers as the map's line
 * layers, at the most zoomed-in stop. For a swatch beside a line's name.
 */
export function transitLineLook(mode: string): TransitLineLook {
  const [, factor, casing] =
    TRANSIT_WIDTH_STOPS[TRANSIT_WIDTH_STOPS.length - 1]!;
  const width = modeStyle(mode).width * factor;
  return {
    width,
    casingWidth: width + casing,
    cap: BUTT_CAP_MODES.includes(mode) ? "butt" : "round",
    opacity: TRANSIT_LINE_OPACITY,
  };
}

/** The feature-state keys the highlight ring reads. */
export const HIGHLIGHT_STATES = ["hover", "selected"] as const;

/**
 * A ring under a point's icon, shown while the feature's state has `hover`
 * or `selected`. Feature state, not a filter: nothing is laid out again.
 */
function highlightLayer(
  id: string,
  source: string,
  o: {
    readonly filter?: FilterSpecification;
    readonly visibility?: "visible" | "none";
    readonly translate: readonly [number, number];
    /** `[zoom, radius, ...]` stops. */
    readonly radius: readonly number[];
    readonly ring: string;
    readonly fill: string;
  },
): LayerSpecification {
  const shown = [
    "case",
    ["any", ["boolean", ["feature-state", "hover"], false], [
      "boolean",
      ["feature-state", "selected"],
      false,
    ]],
    1,
    0,
  ] as unknown as ExpressionSpecification;
  return {
    id,
    type: "circle",
    source,
    ...(o.filter === undefined ? {} : { filter: o.filter }),
    layout: { visibility: o.visibility ?? "visible" },
    paint: {
      "circle-radius": [
        "interpolate",
        ["linear"],
        ["zoom"],
        ...o.radius,
      ] as unknown as ExpressionSpecification,
      "circle-translate": [o.translate[0], o.translate[1]],
      "circle-color": o.fill,
      "circle-opacity": shown,
      "circle-stroke-color": o.ring,
      "circle-stroke-width": [
        "case",
        ["boolean", ["feature-state", "selected"], false],
        3,
        2,
      ] as unknown as ExpressionSpecification,
      "circle-stroke-opacity": shown,
    },
  };
}

/** Pixel ratio of every image the surface registers. */
export const IMAGE_RATIO = 2;

/**
 * The filter of every GL layer whose visibility depends on several toggles
 * (zones, POIs, players). A layer that one toggle owns uses `visibility`.
 */
export function filtersFor(
  visible: ReadonlySet<MapLayerId>,
): Readonly<Record<string, FilterSpecification>> {
  const idsIn = (ids: readonly MapLayerId[]) =>
    layerFilter(ids.filter((id) => visible.has(id)));
  const zones = idsIn(ZONE_LAYER_IDS);
  const pois = idsIn(POI_LAYER_IDS);
  const players = idsIn(PLAYER_LAYER_IDS);
  return {
    [GL.zonesFill]: zones,
    [GL.zonesLine]: zones,
    [GL.zonesLabel]: zones,
    [GL.poiHighlight]: pois,
    [GL.pois]: pois,
    [GL.poiLabels]: ["all", pois, ["!=", ["get", "name"], ""]],
    [GL.halosFill]: players,
    [GL.halosLine]: players,
    [GL.cones]: ["all", players, [">=", ["get", "heading"], 0]],
    [GL.players]: players,
    [GL.ages]: ["all", players, ["!=", ["get", "ageLabel"], ""]],
  };
}

export interface OverlayOptions {
  readonly palette: MapPalette;
  /** Text font stacks for the overlay labels. */
  readonly fonts: {
    readonly regular: readonly string[];
    readonly medium: readonly string[];
  };
  /** Whether the basemap is dark. */
  readonly dark: boolean;
}

/**
 * The overlay layers in drawing order, from under the stations to the
 * players on top. `visible` is the set of toggles that start on.
 */
export function overlayLayers(
  o: OverlayOptions,
  visible: ReadonlySet<MapLayerId>,
): LayerSpecification[] {
  const p = o.palette;
  const text = p.base.label.text;
  const halo = p.base.label.halo;
  // Lines are cased in the ground colour, so a line reads as cut into the map
  // and lines that cross or run side by side stay apart (Citymapper, Google).
  const casing = p.base.land;
  const on = (id: MapLayerId) => visible.has(id) ? "visible" : "none";
  const filters = filtersFor(visible);
  const byMode = (
    pick: (m: ModeStyle) => number,
  ): ExpressionSpecification =>
    [
      "match",
      ["get", "mode"],
      ...Object.entries(MODE_STYLES).flatMap((
        [mode, style],
      ) => [mode, pick(style)]),
      pick(MODE_FALLBACK),
    ] as unknown as ExpressionSpecification;
  const labelLayout = {
    "text-font": [...o.fonts.medium],
    "text-size": 12,
    "text-max-width": 8,
    "text-padding": 4,
  };

  const layers: LayerSpecification[] = [];

  // Outside of the border is dimmed.
  layers.push({
    id: GL.mask,
    type: "fill",
    source: SOURCES.mask,
    layout: { visibility: on("border") },
    paint: { "fill-color": p.border.mask, "fill-antialias": false },
  });

  // What the questions have ruled out: one neutral, hue-free shape with a
  // hatch over it, so the mask reads in greyscale and does not pile up colour
  // as questions accumulate (04 §2.2.7). Below lines and labels.
  layers.push({
    id: GL.eliminatedFill,
    type: "fill",
    source: SOURCES.eliminated,
    layout: { visibility: on("eliminated") },
    paint: { "fill-color": p.eliminated.fill, "fill-antialias": false },
  }, {
    id: GL.eliminatedHatch,
    type: "fill",
    source: SOURCES.eliminated,
    layout: { visibility: on("eliminated") },
    paint: { "fill-pattern": "eliminated-hatch" },
  });

  // Administrative divisions, one line layer per level so the dash can differ.
  const levelPaint: Readonly<
    Record<DivisionLevel, { width: number; dash: number[] | undefined }>
  > = {
    1: { width: 2.5, dash: undefined },
    2: { width: 2, dash: [5, 3] },
    3: { width: 1.5, dash: [2.5, 2.5] },
    4: { width: 1.25, dash: [1, 2.5] },
  };
  const levelMinZoom: Record<DivisionLevel, number> = {
    1: 8,
    2: 11,
    3: 12,
    4: 13,
  };
  const levelTextSize: Record<DivisionLevel, number> = {
    1: 13,
    2: 12,
    3: 11,
    4: 10,
  };
  // Division names go on top of the lines drawn later (transit, zones), so no
  // line cuts through a name; they are added after those layers.
  const divisionLabels: LayerSpecification[] = [];
  for (const level of DIVISION_LEVELS) {
    const style = levelPaint[level];
    layers.push({
      id: divisionLine(level),
      type: "line",
      source: SOURCES.divisions,
      filter: ["==", ["get", "level"], level],
      layout: {
        visibility: on(`adminDivisions:${level}`),
        "line-join": "round",
      },
      paint: {
        "line-color": mix(text, p.base.land, 0.25),
        "line-width": style.width,
        "line-opacity": 0.85,
        ...(style.dash === undefined ? {} : { "line-dasharray": style.dash }),
      },
    });
    divisionLabels.push({
      id: divisionLabel(level),
      type: "symbol",
      source: SOURCES.divisions,
      minzoom: levelMinZoom[level],
      filter: ["==", ["get", "level"], level],
      layout: {
        visibility: on(`adminDivisions:${level}`),
        ...labelLayout,
        "text-field": ["get", "name"],
        "text-size": levelTextSize[level],
        "text-transform": "uppercase",
        "text-letter-spacing": 0.12,
        "text-max-width": 7,
      },
      paint: {
        "text-color": mix(text, p.base.land, 0.15),
        "text-halo-color": halo,
        "text-halo-width": 1.8,
        "text-opacity": 0.9,
      },
    });
  }

  // Exclusion zones: hatched, with a red edge.
  layers.push({
    id: GL.exclusionsFill,
    type: "fill",
    source: SOURCES.exclusions,
    layout: { visibility: on("exclusions") },
    paint: { "fill-pattern": "hatch", "fill-opacity": 1 },
  }, {
    id: GL.exclusionsLine,
    type: "line",
    source: SOURCES.exclusions,
    layout: { visibility: on("exclusions"), "line-join": "round" },
    paint: { "line-color": p.exclusion, "line-width": 2 },
  });

  // Question geometry (04 §5.7 `QuestionGeometryOverlay`): the rulebook's
  // flat fills. Outcomes that need a pattern for red/green and hotter/colder
  // have their own layer, since a pattern cannot depend on the feature.
  const outcomeIs = (
    ...outcomes: DiagramOutcome[]
  ): ExpressionSpecification => [
    "in",
    ["get", "look"],
    ["literal", outcomes],
  ];
  const qOpacity: ExpressionSpecification = [
    "match",
    ["get", "mode"],
    "preview",
    0.35,
    1,
  ];
  // The ruled-out side is the mask's look, which stays readable in a preview.
  const qNoOpacity: ExpressionSpecification = [
    "match",
    ["get", "mode"],
    "preview",
    0.7,
    1,
  ];
  const qVisible = { visibility: on("questions") } as const;
  layers.push({
    id: GL.qFill,
    type: "fill",
    source: SOURCES.qAreas,
    filter: outcomeIs("yes", "tentacleHit", "tentacleOther"),
    layout: qVisible,
    paint: {
      "fill-color": [
        "match",
        ["get", "look"],
        "yes",
        p.diagram.yes,
        "tentacleHit",
        p.diagram.tentacleHit,
        p.diagram.tentacleOther,
      ],
      "fill-opacity": qOpacity,
      "fill-antialias": false,
    },
  }, {
    id: GL.qNo,
    type: "fill",
    source: SOURCES.qAreas,
    filter: outcomeIs("no"),
    layout: qVisible,
    paint: { "fill-pattern": "diagram:no", "fill-opacity": qNoOpacity },
  }, {
    id: GL.qHotter,
    type: "fill",
    source: SOURCES.qAreas,
    filter: outcomeIs("hotter"),
    layout: qVisible,
    paint: { "fill-pattern": "diagram:hotter", "fill-opacity": qOpacity },
  }, {
    id: GL.qColder,
    type: "fill",
    source: SOURCES.qAreas,
    filter: outcomeIs("colder"),
    layout: qVisible,
    paint: { "fill-pattern": "diagram:colder", "fill-opacity": qOpacity },
  }, {
    // The edge of each region in the colour of its question's category, which
    // ties the shape to its question card.
    id: GL.qOutline,
    type: "line",
    source: SOURCES.qAreas,
    layout: { ...qVisible, "line-join": "round" },
    paint: {
      "line-color": [
        "match",
        ["get", "category"],
        "matching",
        p.question.matching,
        "measuring",
        p.question.measuring,
        "radar",
        p.question.radar,
        "thermometer",
        p.question.thermometer,
        "photo",
        p.question.photo,
        p.question.tentacle,
      ],
      "line-width": 1.5,
      "line-opacity": 0.9,
    },
  });

  // The game border: a quiet line, the dimmed outside does most of the work.
  // A thin casing in the ground colour keeps it clear of what runs under it.
  // A zoom curve has to be the top-level expression, so the casing has its own.
  const borderWidth = (extra: number): ExpressionSpecification => [
    "interpolate",
    ["linear"],
    ["zoom"],
    8,
    1.25 + extra,
    13,
    2 + extra,
    17,
    3 + extra,
  ];
  layers.push({
    id: GL.borderCasing,
    type: "line",
    source: SOURCES.border,
    layout: { visibility: on("border"), "line-join": "round" },
    paint: {
      "line-color": casing,
      "line-width": borderWidth(2.5),
      "line-opacity": 0.7,
    },
  }, {
    id: GL.borderLine,
    type: "line",
    source: SOURCES.border,
    layout: { visibility: on("border"), "line-join": "round" },
    paint: {
      "line-color": p.border.game,
      "line-width": borderWidth(0),
      "line-opacity": 0.7,
    },
  });

  // The edge of what is still possible, and the dashed lines of the
  // questions (radius, bisector, buffer).
  layers.push({
    id: GL.candidatesCasing,
    type: "line",
    source: SOURCES.candidates,
    layout: { visibility: on("candidates"), "line-join": "round" },
    paint: {
      "line-color": casing,
      "line-width": 4,
      "line-opacity": 0.7,
    },
  }, {
    id: GL.candidatesLine,
    type: "line",
    source: SOURCES.candidates,
    layout: { visibility: on("candidates"), "line-join": "round" },
    paint: { "line-color": p.candidate.edge, "line-width": 1.5 },
  }, {
    id: GL.qLinesCasing,
    type: "line",
    source: SOURCES.qLines,
    layout: { ...qVisible, "line-join": "round" },
    paint: { "line-color": casing, "line-width": 4.5, "line-opacity": 0.75 },
  }, {
    id: GL.qLines,
    type: "line",
    source: SOURCES.qLines,
    layout: { ...qVisible, "line-join": "round" },
    paint: {
      "line-color": p.diagram.radius,
      "line-width": 2,
      "line-dasharray": [3, 2],
    },
  });

  // Transit. Operator colours are data; mode is dash and width as well.
  for (
    const [casingId, lineId, labelId, source, id] of [
      [
        GL.transitCasing,
        GL.transitLine,
        GL.transitLabel,
        SOURCES.transit,
        "transitLines",
      ],
      [
        GL.metroCasing,
        GL.metroLine,
        GL.metroLabel,
        SOURCES.metro,
        "metroLines",
      ],
    ] as const
  ) {
    layers.push({
      id: casingId,
      type: "line",
      source,
      layout: {
        visibility: on(id),
        "line-join": "round",
        "line-cap": "round",
      },
      paint: {
        "line-color": casing,
        "line-width": [
          "interpolate",
          ["linear"],
          ["zoom"],
          ...TRANSIT_WIDTH_STOPS.flatMap(([zoom, factor, extra]) => [
            zoom,
            ["+", ["*", byMode((m) => m.width), factor], extra],
          ]),
        ] as unknown as ExpressionSpecification,
      },
    }, {
      id: lineId,
      type: "line",
      source,
      layout: {
        visibility: on(id),
        "line-join": "round",
        "line-cap": [
          "match",
          ["get", "mode"],
          [...BUTT_CAP_MODES],
          "butt",
          "round",
        ] as unknown as ExpressionSpecification,
      },
      paint: {
        "line-color": [
          "case",
          ["==", ["get", "color"], ""],
          p.border.game,
          ["get", "color"],
        ],
        "line-width": [
          "interpolate",
          ["linear"],
          ["zoom"],
          ...TRANSIT_WIDTH_STOPS.flatMap(([zoom, factor]) => [
            zoom,
            ["*", byMode((m) => m.width), factor],
          ]),
        ] as unknown as ExpressionSpecification,
        // Operator colours are loud next to each other; a touch of the
        // ground colour calms them without changing the hue.
        "line-opacity": TRANSIT_LINE_OPACITY,
      },
    }, {
      id: labelId,
      type: "symbol",
      source,
      minzoom: 13,
      layout: {
        visibility: on(id),
        "symbol-placement": "line",
        "symbol-spacing": 320,
        "text-field": ["get", "name"],
        ...labelLayout,
        "text-keep-upright": true,
        "text-letter-spacing": 0.04,
      },
      paint: {
        "text-color": text,
        "text-halo-color": halo,
        "text-halo-width": 1.8,
      },
    });
  }

  // Hiding zones.
  layers.push({
    id: GL.zonesFill,
    type: "fill",
    source: SOURCES.zones,
    filter: filters[GL.zonesFill]!,
    paint: {
      "fill-color": p.zone.hider.fill,
      "fill-opacity": [
        "match",
        ["get", "variant"],
        "own",
        1,
        "preview",
        0.5,
        0,
      ],
    },
  }, {
    id: GL.zonesLine,
    type: "line",
    source: SOURCES.zones,
    filter: filters[GL.zonesLine]!,
    layout: { "line-join": "round" },
    paint: {
      "line-color": [
        "match",
        ["get", "variant"],
        "revealed",
        p.zone.revealed,
        p.zone.hider.stroke,
      ],
      "line-width": ["match", ["get", "variant"], "own", 3, 2],
      "line-dasharray": ["literal", [2, 1.4]],
    },
  }, {
    id: GL.zonesLabel,
    type: "symbol",
    source: SOURCES.zoneLabels,
    filter: filters[GL.zonesLabel]!,
    layout: {
      ...labelLayout,
      "text-field": ["get", "label"],
      "text-anchor": "bottom",
      "text-offset": [0, -0.4],
      "text-allow-overlap": true,
    },
    paint: {
      "text-color": p.zone.hider.stroke,
      "text-halo-color": halo,
      "text-halo-width": 2,
    },
  });

  layers.push(...divisionLabels);

  // POIs, one layer with the category in the image name. Under the icons, a
  // ring that shows on the one the mouse is over and on the selected one,
  // from feature state, so nothing is laid out again.
  layers.push(highlightLayer(GL.poiHighlight, SOURCES.pois, {
    filter: filters[GL.poiHighlight]!,
    // The pin stands on its point: the ring goes round its head.
    translate: [0, -10],
    radius: [8, 5, 11, 7, 14, 11, 17, 13],
    ring: text,
    fill: halo,
  }));
  layers.push({
    id: GL.pois,
    type: "symbol",
    source: SOURCES.pois,
    filter: filters[GL.pois]!,
    layout: {
      "icon-image": ["concat", "poi:", ["get", "category"]],
      "icon-anchor": "bottom",
      // Small when zoomed out, where they are dense, so they stay readable.
      "icon-size": [
        "interpolate",
        ["linear"],
        ["zoom"],
        8,
        0.35,
        11,
        0.55,
        14,
        0.95,
        17,
        1.15,
      ],
      // A place the player turned on shows at every zoom: icons never drop
      // for a collision. They still take their place in the collision
      // index, so a label that would cover one drops instead (the name is
      // the optional part).
      "icon-allow-overlap": true,
      "icon-ignore-placement": false,
      "icon-padding": 3,
      "symbol-sort-key": ["case", ["==", ["get", "name"], ""], 1, 0],
    },
    paint: {},
  }, {
    id: GL.poiLabels,
    type: "symbol",
    source: SOURCES.pois,
    minzoom: 15,
    filter: filters[GL.poiLabels]!,
    layout: {
      ...labelLayout,
      "text-field": ["get", "name"],
      "text-anchor": "top",
      "text-offset": [0, 0.3],
      "text-optional": true,
    },
    paint: {
      "text-color": text,
      "text-halo-color": halo,
      "text-halo-width": 1.8,
    },
  });

  // Stations, with the same ring under them.
  layers.push(highlightLayer(GL.stationHighlight, SOURCES.stations, {
    visibility: on("stations"),
    translate: [0, 0],
    radius: [8, 5, 11, 7, 13, 9, 15, 13, 17, 16],
    ring: text,
    fill: halo,
  }));
  layers.push({
    id: GL.stations,
    type: "symbol",
    source: SOURCES.stations,
    layout: {
      visibility: on("stations"),
      "icon-image": ["concat", "station:", ["get", "state"]],
      "icon-size": [
        "interpolate",
        ["linear"],
        ["zoom"],
        // Never so small that a station seems to vanish when zoomed out.
        8,
        0.2,
        11,
        0.28,
        13,
        0.36,
        15,
        0.62,
        17,
        0.85,
      ],
      // Every station is drawn (they are the game), but they take their
      // place in the collision index, so basemap labels move out of the way
      // or drop instead of being covered.
      "icon-allow-overlap": true,
      "icon-ignore-placement": false,
      "symbol-sort-key": [
        "match",
        ["get", "state"],
        "selected",
        3,
        "timeTrap",
        2,
        "revealed",
        2,
        "eliminated",
        0,
        1,
      ],
    },
    paint: {},
  }, {
    id: GL.stationLabels,
    type: "symbol",
    source: SOURCES.stations,
    minzoom: 13,
    layout: {
      visibility: on("stations"),
      ...labelLayout,
      "text-field": ["get", "name"],
      "text-anchor": "top",
      "text-offset": [0, 0.9],
      "text-optional": true,
      "text-padding": 6,
      "text-size": ["interpolate", ["linear"], ["zoom"], 12, 11, 16, 13],
    },
    paint: {
      "text-color": [
        "match",
        ["get", "state"],
        "eliminated",
        mix(text, p.base.land, 0.45),
        text,
      ],
      "text-halo-color": halo,
      "text-halo-width": 1.8,
    },
  });

  // The seekers' ask points, the features a question used and its labels.
  // They sit above the stations and take their place in the collision index
  // first, so basemap labels give way to them.
  const questionPoint = (...kinds: string[]): ExpressionSpecification => [
    "in",
    ["get", "kind"],
    ["literal", kinds],
  ];
  // Region labels are chips: white capitals on a navy plate, so a label reads
  // on any fill and does not look like a basemap name.
  const questionLabel: SymbolLayerSpecification["layout"] = {
    "icon-image": "diagram:label",
    "icon-text-fit": "both",
    "icon-text-fit-padding": [3, 8, 3, 8],
    "text-field": ["get", "text"],
    "text-font": [...o.fonts.medium],
    "text-size": 11,
    "text-transform": "uppercase",
    "text-letter-spacing": 0.06,
    "text-max-width": 9,
    "text-padding": 6,
    "text-line-height": 1.1,
  };
  const questionLabelPaint: SymbolLayerSpecification["paint"] = {
    "text-color": p.diagram.label,
  };
  layers.push({
    // Region labels. Drawn first of this group, so the markers above are
    // placed before them and a label moves to the side of a star or a dot
    // instead of covering it.
    id: GL.qLabels,
    type: "symbol",
    source: SOURCES.qLabels,
    filter: ["!", ["get", "below"]],
    layout: {
      ...qVisible,
      ...questionLabel,
      "text-variable-anchor": ["center", "right", "left", "top", "bottom"],
      "text-radial-offset": 1,
    },
    paint: questionLabelPaint,
  }, {
    // The hider's own caption sits under their dot.
    id: GL.qLabelsBelow,
    type: "symbol",
    source: SOURCES.qLabels,
    filter: ["get", "below"],
    layout: {
      ...qVisible,
      ...questionLabel,
      "text-anchor": "top",
      "text-offset": [0, 1.1],
    },
    paint: questionLabelPaint,
  }, {
    id: GL.qFeatures,
    type: "circle",
    source: SOURCES.qPoints,
    filter: questionPoint("feature"),
    layout: qVisible,
    paint: {
      "circle-radius": 4,
      "circle-color": p.diagram.feature,
      "circle-stroke-color": halo,
      "circle-stroke-width": 1.5,
    },
  }, {
    id: GL.qFeatureNames,
    type: "symbol",
    source: SOURCES.qPoints,
    filter: ["all", questionPoint("feature"), ["!=", ["get", "name"], ""]],
    layout: {
      ...qVisible,
      ...labelLayout,
      "text-field": ["get", "name"],
      "text-anchor": "top",
      "text-offset": [0, 0.7],
      "text-optional": true,
    },
    paint: {
      "text-color": text,
      "text-halo-color": halo,
      "text-halo-width": 1.8,
    },
  }, {
    id: GL.qStars,
    type: "symbol",
    source: SOURCES.qPoints,
    filter: questionPoint("ask", "askEnd"),
    layout: {
      ...qVisible,
      "icon-image": [
        "match",
        ["get", "kind"],
        "askEnd",
        "diagram:askEnd",
        "diagram:ask",
      ],
      "icon-size": [
        "interpolate",
        ["linear"],
        ["zoom"],
        10,
        0.75,
        14,
        1,
        17,
        1.2,
      ],
      "icon-allow-overlap": true,
      "icon-ignore-placement": false,
      // An ask point can carry a caption, the time it was asked; it gives
      // way to other labels, the star does not.
      ...labelLayout,
      "text-field": ["get", "name"],
      "text-anchor": "top",
      "text-offset": [0, 1],
      "text-optional": true,
    },
    paint: {
      "text-color": text,
      "text-halo-color": halo,
      "text-halo-width": 1.8,
    },
  }, {
    id: GL.qHider,
    type: "symbol",
    source: SOURCES.qPoints,
    filter: questionPoint("hider"),
    layout: {
      ...qVisible,
      "icon-image": playerIconName("hider", "fresh", true),
      "icon-size": [
        "interpolate",
        ["linear"],
        ["zoom"],
        10,
        0.8,
        14,
        1,
        17,
        1.15,
      ],
      "icon-allow-overlap": true,
      "icon-ignore-placement": false,
    },
    paint: {},
  });

  layers.push(...annotationLayers(o, on("annotations")));
  layers.push(...editorLayers(o));

  // Players.
  const roleFill = (hider: string, seeker: string) =>
    [
      "match",
      ["get", "role"],
      "hider",
      hider,
      seeker,
    ] as ExpressionSpecification;
  layers.push({
    id: GL.halosFill,
    type: "fill",
    source: SOURCES.halos,
    filter: filters[GL.halosFill]!,
    paint: {
      "fill-color": roleFill(
        fade(p.player.hider.disc, 0.14),
        fade(p.player.seeker.disc, 0.14),
      ),
    },
  }, {
    id: GL.halosLine,
    type: "line",
    source: SOURCES.halos,
    filter: filters[GL.halosLine]!,
    paint: {
      "line-color": roleFill(
        fade(p.player.hider.disc, 0.5),
        fade(p.player.seeker.disc, 0.5),
      ),
      "line-width": 1,
    },
  }, {
    id: GL.cones,
    type: "symbol",
    source: SOURCES.players,
    filter: filters[GL.cones]!,
    layout: {
      "icon-image": ["concat", "cone:", ["get", "role"]],
      "icon-rotate": ["get", "heading"],
      "icon-rotation-alignment": "map",
      "icon-pitch-alignment": "map",
      "icon-allow-overlap": true,
      "icon-ignore-placement": true,
    },
    paint: {},
  }, {
    id: GL.players,
    type: "symbol",
    source: SOURCES.players,
    filter: filters[GL.players]!,
    layout: {
      "icon-image": ["get", "icon"],
      // Players and their age chips always draw, and keep labels below them
      // out of the way instead of covering them.
      "icon-allow-overlap": true,
      "icon-ignore-placement": false,
      "icon-size": [
        "interpolate",
        ["linear"],
        ["zoom"],
        9,
        0.8,
        14,
        1,
        17,
        1.15,
      ],
      "text-field": ["get", "initial"],
      "text-font": [...o.fonts.medium],
      "text-size": 12,
      "text-allow-overlap": true,
      "text-ignore-placement": false,
      "symbol-sort-key": ["case", ["==", ["get", "group"], "self"], 2, 1],
    },
    paint: {
      // On a faint stale fill neither the ring colour (white) nor the role
      // colour reads; the label ink does, in both themes.
      "text-color": [
        "case",
        ["==", ["get", "tier"], "stale"],
        text,
        roleFill(p.player.hider.ring, p.player.seeker.ring),
      ],
      "icon-opacity": ["get", "opacity"],
      "text-opacity": ["get", "opacity"],
    },
  }, {
    id: GL.ages,
    type: "symbol",
    source: SOURCES.players,
    filter: filters[GL.ages]!,
    layout: {
      "icon-image": "chip",
      "icon-text-fit": "both",
      "icon-text-fit-padding": [1, 5, 1, 5],
      "icon-allow-overlap": true,
      "icon-ignore-placement": false,
      "text-field": ["get", "ageLabel"],
      "text-font": [...o.fonts.medium],
      "text-size": 11,
      "text-anchor": "top",
      "text-offset": [0, 1.35],
      "text-allow-overlap": true,
      "text-ignore-placement": false,
    },
    paint: {
      "text-color": text,
      "icon-opacity": 1,
    },
  });

  return layers;
}

/** The GL layers of the seekers' annotations, which the `annotations` toggle switches. */
export const ANNOTATION_GL_LAYERS: readonly string[] = [
  GL.annAreaFill,
  GL.annAreaHatch,
  GL.annGlowArea,
  GL.annGlowLine,
  GL.annAreaCasing,
  GL.annAreaEdge,
  GL.annAreaEdgeDashed,
  GL.annLineCasing,
  GL.annLine,
  GL.annGlowPoint,
  GL.annGlowPin,
  GL.annMarks,
  GL.annPins,
  GL.annLabels,
];

/** The layers a tap or a hover can hit, topmost first. */
export const ANNOTATION_HIT_LAYERS: readonly string[] = [
  GL.annLabels,
  GL.annPins,
  GL.annMarks,
  GL.annLine,
  GL.annAreaEdge,
  GL.annAreaEdgeDashed,
  GL.annAreaFill,
  GL.annAreaHatch,
];

/** Layer ids that a toggle switches through `visibility` (the rest use filters). */
export const VISIBILITY_LAYERS: Readonly<
  Partial<Record<MapLayerId, readonly string[]>>
> = {
  border: [GL.mask, GL.borderCasing, GL.borderLine],
  exclusions: [GL.exclusionsFill, GL.exclusionsLine],
  eliminated: [GL.eliminatedFill, GL.eliminatedHatch],
  candidates: [GL.candidatesCasing, GL.candidatesLine],
  questions: [
    GL.qFill,
    GL.qNo,
    GL.qHotter,
    GL.qColder,
    GL.qOutline,
    GL.qLinesCasing,
    GL.qLines,
    GL.qFeatures,
    GL.qFeatureNames,
    GL.qStars,
    GL.qHider,
    GL.qLabels,
    GL.qLabelsBelow,
  ],
  stations: [GL.stationHighlight, GL.stations, GL.stationLabels],
  annotations: ANNOTATION_GL_LAYERS,
  transitLines: [GL.transitCasing, GL.transitLine, GL.transitLabel],
  metroLines: [GL.metroCasing, GL.metroLine, GL.metroLabel],
  "adminDivisions:1": [divisionLine(1), divisionLabel(1)],
  "adminDivisions:2": [divisionLine(2), divisionLabel(2)],
  "adminDivisions:3": [divisionLine(3), divisionLabel(3)],
  "adminDivisions:4": [divisionLine(4), divisionLabel(4)],
};

/**
 * The seekers' annotations (02 §4.6) and the drawing in progress. A pen in the
 * ink colour, cased in the ground colour like the transit lines, so a drawing
 * reads on any basemap. Manual constraints look hand-made: an eliminate area
 * is crosshatched with a dashed edge (the engine's mask has a single hatch), a
 * station mark is a badge with a glyph. The selected annotation has a glow in
 * the focus colour and a hovered one a fainter glow; not yet synced ones are
 * faded. The draft is drawn in the focus colour and is never toggled off.
 */
function annotationLayers(
  o: OverlayOptions,
  visibility: "visible" | "none",
): LayerSpecification[] {
  const a = o.palette.annotation;
  const halo = a.casing;
  const layout = { visibility } as const;
  const kind = (k: string): ExpressionSpecification => [
    "==",
    ["get", "kind"],
    k,
  ];
  const purpose = (k: string): ExpressionSpecification => [
    "==",
    ["get", "purpose"],
    k,
  ];
  const emphasised: ExpressionSpecification = [">=", ["get", "emphasis"], 1];
  const faded = (value: number): ExpressionSpecification => [
    "case",
    ["get", "pending"],
    value * 0.55,
    value,
  ];
  const glowOpacity: ExpressionSpecification = [
    "match",
    ["get", "emphasis"],
    2,
    0.4,
    0.2,
  ];
  const plus = (base: number, step: number): ExpressionSpecification => [
    "+",
    base,
    ["*", ["get", "emphasis"], step],
  ];
  const glow = (id: string, source: string): LayerSpecification => ({
    id,
    type: "line",
    source,
    filter: emphasised,
    layout: { ...layout, "line-join": "round", "line-cap": "round" },
    paint: {
      "line-color": a.selected,
      "line-width": 12,
      "line-opacity": glowOpacity,
      "line-blur": 1,
    },
  });
  const textFont = [...o.fonts.medium];
  return [
    {
      id: GL.annAreaFill,
      type: "fill",
      source: SOURCES.annAreas,
      filter: ["!", purpose("eliminate")],
      layout,
      paint: {
        "fill-color": [
          "match",
          ["get", "purpose"],
          "focus",
          a.focusFill,
          a.noteFill,
        ],
        "fill-opacity": faded(1),
        "fill-antialias": false,
      },
    },
    {
      id: GL.annAreaHatch,
      type: "fill",
      source: SOURCES.annAreas,
      filter: purpose("eliminate"),
      layout,
      paint: { "fill-pattern": "ann:eliminate", "fill-opacity": faded(1) },
    },
    glow(GL.annGlowArea, SOURCES.annAreas),
    glow(GL.annGlowLine, SOURCES.annLines),
    {
      id: GL.annAreaCasing,
      type: "line",
      source: SOURCES.annAreas,
      layout: { ...layout, "line-join": "round" },
      paint: {
        "line-color": halo,
        "line-width": ["match", ["get", "purpose"], "focus", 6, 5],
        "line-opacity": faded(0.8),
      },
    },
    {
      id: GL.annAreaEdge,
      type: "line",
      source: SOURCES.annAreas,
      filter: ["!", purpose("eliminate")],
      layout: { ...layout, "line-join": "round" },
      paint: {
        "line-color": [
          "match",
          ["get", "purpose"],
          "focus",
          a.focus,
          a.ink,
        ],
        "line-width": [
          "match",
          ["get", "purpose"],
          "focus",
          plus(3, 0.5),
          plus(2, 0.5),
        ],
        "line-opacity": faded(1),
      },
    },
    {
      id: GL.annAreaEdgeDashed,
      type: "line",
      source: SOURCES.annAreas,
      filter: purpose("eliminate"),
      layout: { ...layout, "line-join": "round" },
      paint: {
        "line-color": a.ink,
        "line-width": plus(2, 0.5),
        "line-dasharray": [3, 2],
        "line-opacity": faded(1),
      },
    },
    {
      id: GL.annLineCasing,
      type: "line",
      source: SOURCES.annLines,
      layout: { ...layout, "line-join": "round", "line-cap": "round" },
      paint: {
        "line-color": halo,
        "line-width": plus(6.5, 1),
        "line-opacity": faded(0.9),
      },
    },
    {
      id: GL.annLine,
      type: "line",
      source: SOURCES.annLines,
      layout: { ...layout, "line-join": "round", "line-cap": "round" },
      paint: {
        "line-color": a.ink,
        "line-width": plus(3.5, 1),
        "line-opacity": faded(1),
      },
    },
    {
      id: GL.annGlowPoint,
      type: "circle",
      source: SOURCES.annPoints,
      filter: ["all", emphasised, kind("station")],
      layout,
      paint: {
        "circle-radius": 20,
        "circle-color": a.selected,
        "circle-opacity": ["match", ["get", "emphasis"], 2, 0.25, 0.12],
        "circle-stroke-color": a.selected,
        "circle-stroke-width": ["match", ["get", "emphasis"], 2, 2.5, 1.5],
      },
    },
    {
      id: GL.annGlowPin,
      type: "circle",
      source: SOURCES.annPoints,
      filter: ["all", emphasised, kind("pin")],
      layout,
      paint: {
        "circle-radius": 17,
        "circle-translate": [0, -17],
        "circle-color": a.selected,
        "circle-opacity": ["match", ["get", "emphasis"], 2, 0.25, 0.12],
        "circle-stroke-color": a.selected,
        "circle-stroke-width": ["match", ["get", "emphasis"], 2, 2.5, 1.5],
      },
    },
    {
      // A badge at the upper right of the station, so the station's own
      // state (ruled out, possible) stays readable under it.
      id: GL.annMarks,
      type: "symbol",
      source: SOURCES.annPoints,
      filter: kind("station"),
      layout: {
        ...layout,
        "icon-image": ["concat", "ann:mark:", ["get", "mark"]],
        "icon-offset": [9, -9],
        "icon-allow-overlap": true,
        "icon-ignore-placement": false,
        "symbol-sort-key": ["get", "emphasis"],
      },
      paint: { "icon-opacity": faded(1) },
    },
    {
      id: GL.annPins,
      type: "symbol",
      source: SOURCES.annPoints,
      filter: kind("pin"),
      layout: {
        ...layout,
        "icon-image": "ann:pin",
        "icon-anchor": "bottom",
        "icon-allow-overlap": true,
        "icon-ignore-placement": false,
        "symbol-sort-key": ["get", "emphasis"],
        "text-field": ["get", "text"],
        "text-font": textFont,
        "text-size": 12,
        "text-anchor": "left",
        "text-offset": [1.2, -1.4],
        "text-max-width": 10,
        "text-optional": true,
      },
      paint: {
        "icon-opacity": faded(1),
        "text-color": a.ink,
        "text-halo-color": halo,
        "text-halo-width": 2,
        "text-opacity": faded(1),
      },
    },
    {
      // A label is the person's own words on a plate, so it does not read as
      // a basemap name. It always draws: they put it there.
      id: GL.annLabels,
      type: "symbol",
      source: SOURCES.annPoints,
      filter: kind("label"),
      layout: {
        ...layout,
        "icon-image": [
          "match",
          ["get", "emphasis"],
          2,
          "ann:label-selected",
          "ann:label",
        ],
        "icon-text-fit": "both",
        "icon-text-fit-padding": [3, 8, 3, 8],
        "icon-allow-overlap": true,
        "icon-ignore-placement": false,
        "text-field": ["get", "text"],
        "text-font": textFont,
        "text-size": 13,
        "text-max-width": 12,
        "text-line-height": 1.15,
        "text-allow-overlap": true,
        "text-ignore-placement": false,
        "symbol-sort-key": ["get", "emphasis"],
      },
      paint: {
        "text-color": a.ink,
        "icon-opacity": faded(1),
        "text-opacity": faded(1),
      },
    },
    // The drawing in progress.
    {
      id: GL.draftFill,
      type: "fill",
      source: SOURCES.annDraft,
      filter: ["==", ["get", "role"], "preview"],
      paint: { "fill-color": a.selected, "fill-opacity": 0.12 },
    },
    {
      id: GL.draftLine,
      type: "line",
      source: SOURCES.annDraft,
      filter: ["==", ["get", "role"], "path"],
      layout: { "line-join": "round", "line-cap": "round" },
      paint: {
        "line-color": a.selected,
        "line-width": ["match", ["get", "tool"], "line", 3.5, 2.5],
      },
    },
    {
      id: GL.draftVertices,
      type: "circle",
      source: SOURCES.annDraft,
      filter: ["in", ["get", "role"], ["literal", ["vertex", "first"]]],
      paint: {
        "circle-radius": ["match", ["get", "role"], "first", 9, 5],
        "circle-color": halo,
        "circle-stroke-color": a.selected,
        "circle-stroke-width": 2.5,
      },
    },
    {
      id: GL.draftTotal,
      type: "symbol",
      source: SOURCES.annDraft,
      filter: ["all", ["==", ["get", "role"], "vertex"], [
        "!=",
        ["get", "text"],
        "",
      ]],
      layout: {
        "icon-image": "chip",
        "icon-text-fit": "both",
        "icon-text-fit-padding": [2, 6, 2, 6],
        "icon-allow-overlap": true,
        "text-field": ["get", "text"],
        "text-font": textFont,
        "text-size": 12,
        "text-anchor": "bottom",
        "text-offset": [0, -1.1],
        "text-allow-overlap": true,
      },
      paint: { "text-color": o.palette.base.label.text },
    },
  ];
}

/**
 * The map editor (02 §1.3–1.6, DS-11): the border as it will be (a faint
 * fill and the game border's edge), the parts it is made of (thin edges, a
 * subtracted part hatched like an exclusion with a dashed red edge), the
 * selected part glowing amber with its corners (discs) and the middles of its
 * edges (small hollow discs, a press inserts a corner), the part being drawn,
 * a boundary previewed before import (dashed blue), and the editor's stations
 * with a ring in the colour of a highlighted line or of an issue. None of
 * these is toggled: they are the editor's tools.
 */
function editorLayers(o: OverlayOptions): LayerSpecification[] {
  const e = o.palette.editor;
  const casing = o.palette.base.land;
  const role = (...roles: string[]): ExpressionSpecification => [
    "in",
    ["get", "role"],
    ["literal", roles],
  ];
  const textFont = [...o.fonts.medium];
  return [
    {
      id: GL.edResultFill,
      type: "fill",
      source: SOURCES.edAreas,
      filter: role("result"),
      paint: { "fill-color": e.fill },
    },
    {
      id: GL.edSubtractFill,
      type: "fill",
      source: SOURCES.edAreas,
      filter: role("subtract"),
      paint: { "fill-pattern": "hatch" },
    },
    {
      id: GL.edPreviewFill,
      type: "fill",
      source: SOURCES.edAreas,
      filter: role("preview"),
      paint: { "fill-color": e.preview, "fill-opacity": 0.08 },
    },
    {
      id: GL.edDrawingFill,
      type: "fill",
      source: SOURCES.edAreas,
      filter: role("drawing"),
      paint: { "fill-color": e.selected, "fill-opacity": 0.14 },
    },
    {
      id: GL.edGlow,
      type: "line",
      source: SOURCES.edEdges,
      filter: ["all", role("part", "subtract"), ["get", "selected"]],
      layout: { "line-join": "round", "line-cap": "round" },
      paint: {
        "line-color": e.selected,
        "line-width": 10,
        "line-opacity": 0.45,
        "line-blur": 1,
      },
    },
    {
      id: GL.edCasing,
      type: "line",
      source: SOURCES.edEdges,
      filter: role("result"),
      layout: { "line-join": "round" },
      paint: { "line-color": casing, "line-width": 5.5 },
    },
    {
      id: GL.edPartEdge,
      type: "line",
      source: SOURCES.edEdges,
      filter: role("part"),
      layout: { "line-join": "round" },
      paint: {
        "line-color": [
          "case",
          ["get", "selected"],
          e.selected,
          e.edge,
        ] as ExpressionSpecification,
        "line-width": ["case", ["get", "selected"], 2, 1],
        "line-opacity": ["case", ["get", "selected"], 1, 0.35],
        "line-dasharray": [2, 2],
      },
    },
    {
      id: GL.edResultEdge,
      type: "line",
      source: SOURCES.edEdges,
      filter: role("result"),
      layout: { "line-join": "round" },
      paint: { "line-color": e.edge, "line-width": 2.5 },
    },
    {
      id: GL.edSubtractEdge,
      type: "line",
      source: SOURCES.edEdges,
      filter: role("subtract"),
      layout: { "line-join": "round" },
      paint: {
        "line-color": e.subtract,
        "line-width": ["case", ["get", "selected"], 2.5, 2],
        "line-dasharray": [2.5, 1.5],
      },
    },
    {
      id: GL.edPreviewEdge,
      type: "line",
      source: SOURCES.edEdges,
      filter: role("preview"),
      layout: { "line-join": "round" },
      paint: {
        "line-color": e.preview,
        "line-width": 2,
        "line-dasharray": [3, 2],
      },
    },
    {
      id: GL.edDrawingEdge,
      type: "line",
      source: SOURCES.edEdges,
      filter: role("drawing"),
      layout: { "line-join": "round", "line-cap": "round" },
      paint: { "line-color": e.selected, "line-width": 2.5 },
    },
    // The editor's stations: a ring under the station image for a
    // highlighted line, an issue, or a station picked for a merge.
    {
      id: GL.edStationRings,
      type: "circle",
      source: SOURCES.edStations,
      filter: [
        "any",
        ["!=", ["get", "highlight"], ""],
        ["!=", ["get", "issue"], ""],
        ["get", "picked"],
      ],
      paint: {
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 10, 7, 15, 12],
        "circle-color": "rgba(0,0,0,0)",
        "circle-stroke-width": 3,
        "circle-stroke-color": [
          "case",
          ["==", ["get", "issue"], "error"],
          e.issueError,
          ["==", ["get", "issue"], "warning"],
          e.issueWarning,
          ["get", "picked"],
          e.selected,
          ["get", "highlight"],
        ] as ExpressionSpecification,
      },
    },
    {
      id: GL.edStations,
      type: "symbol",
      source: SOURCES.edStations,
      layout: {
        "icon-image": ["get", "icon"],
        "icon-size": [
          "interpolate",
          ["linear"],
          ["zoom"],
          8,
          0.18,
          11,
          0.26,
          13,
          0.4,
          15,
          0.62,
          17,
          0.85,
        ],
        "icon-allow-overlap": true,
        "icon-ignore-placement": false,
        "symbol-sort-key": [
          "case",
          ["get", "selected"],
          3,
          ["==", ["get", "state"], "excluded"],
          0,
          1,
        ],
      },
      paint: {},
    },
    {
      id: GL.edStationLabels,
      type: "symbol",
      source: SOURCES.edStations,
      minzoom: 13,
      layout: {
        "text-field": ["get", "name"],
        "text-font": textFont,
        "text-size": ["interpolate", ["linear"], ["zoom"], 12, 11, 16, 13],
        "text-anchor": "top",
        "text-offset": [0, 0.9],
        "text-optional": true,
        "text-padding": 6,
        "text-max-width": 9,
      },
      paint: {
        "text-color": [
          "case",
          ["==", ["get", "state"], "excluded"],
          mix(o.palette.base.label.text, o.palette.base.land, 0.45),
          o.palette.base.label.text,
        ] as ExpressionSpecification,
        "text-halo-color": o.palette.base.label.halo,
        "text-halo-width": 1.8,
      },
    },
    // Handles last, so they are on top and take the press.
    {
      id: GL.edMidpoints,
      type: "circle",
      source: SOURCES.edHandles,
      filter: role("mid"),
      paint: {
        // 16 pt across with its edge on touch looks.
        "circle-radius": ["case", ["get", "touch"], 6.5, 4],
        "circle-color": e.handle,
        "circle-opacity": 0.9,
        "circle-stroke-color": e.handleEdge,
        "circle-stroke-width": 1.5,
        "circle-stroke-opacity": 0.7,
      },
    },
    {
      id: GL.edVertices,
      type: "circle",
      source: SOURCES.edHandles,
      filter: role("vertex", "first", "point"),
      paint: {
        // Fingers get corners 24 pt across with their edge (the first and the
        // selected one a little larger); the hit area is 44 pt.
        "circle-radius": [
          "case",
          ["==", ["get", "role"], "first"],
          ["case", ["get", "touch"], 11, 9],
          ["get", "selected"],
          ["case", ["get", "touch"], 11, 8],
          ["case", ["get", "touch"], 9.5, 6],
        ],
        "circle-color": [
          "case",
          ["all", ["get", "selected"], ["==", ["get", "role"], "vertex"]],
          e.selected,
          e.handle,
        ] as ExpressionSpecification,
        "circle-stroke-color": [
          "case",
          ["==", ["get", "role"], "vertex"],
          ["case", ["get", "selected"], e.handle, e.handleEdge],
          e.selected,
        ] as ExpressionSpecification,
        "circle-stroke-width": 2.5,
      },
    },
  ];
}

/** The editor's layers a press can hit. */
export const EDITOR_HIT_LAYERS = {
  vertex: GL.edVertices,
  midpoint: GL.edMidpoints,
  station: GL.edStations,
} as const;
