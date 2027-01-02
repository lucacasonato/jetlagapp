// What the Map tab's map view is given (SCR-08). Plain data: the controller
// (`lib/controllers/game-map.ts`) makes it, the view draws it.
import type {
  BasemapSource,
  Exclusion,
  LayerAvailability,
  MapScene,
  MultiPoly,
  QuestionOverlay,
  StationState,
  ZoneInput,
} from "@jetlag/map";
import type { MsgRef } from "@jetlag/i18n";
import type {
  AnnotationInput,
  AnnotationMark,
  AnnotationShape,
  MapAttributionEntry,
  MapPlayer,
} from "@jetlag/ui";
import type { HistoryItem } from "./questions.ts";

/** What the elimination shows, for the summary and the station marks. */
export interface EliminationView {
  readonly eliminated: MultiPoly;
  readonly candidates: MultiPoly;
  readonly stationStates: ReadonlyMap<string, StationState>;
  readonly remaining: { readonly remaining: number; readonly total: number };
  readonly eliminatedShare: number;
  /** How many constraints this result applied, for tests and reports. */
  readonly applied: number;
}

/** This device's own position: not asked, being found, shown, refused, impossible. */
export type OwnLocation = "off" | "waiting" | "on" | "denied" | "none";

export interface GameMapReady {
  readonly kind: "ready";
  readonly role: "hider" | "seeker" | "spectator";
  readonly scene: MapScene;
  readonly basemap: BasemapSource | null;
  readonly attribution: readonly MapAttributionEntry[];
  readonly availability: LayerAvailability;
  readonly players: readonly MapPlayer[];
  readonly zones: readonly ZoneInput[];
  readonly questions: readonly QuestionOverlay[];
  /**
   * How each question with sides looks, in question order: `pending`,
   * `hatched` or `clear`. Said for tests and reports (`shadingOf`).
   */
  readonly shading: readonly string[];
  /**
   * What the answers rule out, hatched as one shape (`shownExclusion` picks
   * it for the layers that are on). The possible area has no overlay.
   */
  readonly exclusion: Exclusion;
  /** `undefined` before seeking, or while the worker has no answer yet. */
  readonly elimination: EliminationView | undefined;
  /**
   * How each station is marked: the elimination's marks, and a Time Trap on
   * top of them (its station is public to both sides).
   */
  readonly stationStates: ReadonlyMap<string, StationState>;
  readonly own: OwnLocation;
  /**
   * The hider's own zone and position, to frame the map on: hider only, and
   * only as the hider's own state has it.
   */
  readonly focus: readonly [number, number, number, number] | undefined;
  /** How far the hider is outside their hiding zone, in metres. Hider only. */
  readonly outsideZoneM: number | undefined;
  /** The run's newest question, for the status panel. */
  readonly latest: HistoryItem | undefined;
}

export type GameMapSnapshot =
  | { readonly kind: "loading" }
  | { readonly kind: "unavailable" }
  | GameMapReady;

/** What the map shows of the seekers' annotations. Seekers only (D6). */
export interface AnnotationsView {
  /** Every annotation, for the toolbar's selection and the editor. */
  readonly annotations: readonly AnnotationInput[];
  /** What the layer draws. */
  readonly drawn: readonly AnnotationInput[];
  readonly selected: string | undefined;
  readonly canUndo: boolean;
  /** The mark on each station, by station id. */
  readonly marks: ReadonlyMap<string, AnnotationMark>;
  /** Something the server refused, in words. */
  readonly notice: MsgRef | undefined;
  /** The list asked for this annotation to be shown, or edited. */
  readonly focus: { readonly id: string; readonly n: number } | undefined;
  readonly edit: { readonly id: string; readonly n: number } | undefined;
}

export interface AnnotationActions {
  readonly onSelect: (id: string | undefined) => void;
  readonly onCreate: (shape: AnnotationShape) => void;
  readonly onUpdate: (id: string, shape: AnnotationShape) => void;
  readonly onDelete: (id: string) => void;
  readonly onUndo: () => void;
  /** Mark a station, or take its mark off (`undefined`). */
  readonly onMark: (
    stationId: string,
    mark: AnnotationMark | undefined,
  ) => void;
  readonly onDismissNotice: () => void;
}

/** The location simulator, as the Game tab offers it (test builds only). */
export interface SimulationView {
  readonly mode: "off" | "armed" | "on";
  /** Choose a point on the map: opens the Map tab with the click armed. */
  readonly onArm: () => void;
  readonly onStop: () => void;
}
