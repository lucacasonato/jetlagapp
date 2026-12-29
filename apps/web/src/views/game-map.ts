// What the Map tab's map view is given (SCR-08). Plain data: the controller
// (`lib/controllers/game-map.ts`) makes it, the view draws it.
import type {
  BasemapSource,
  LayerAvailability,
  LayerGroup,
  LegendSection,
  MapLayerId,
  MapScene,
  MultiPoly,
  QuestionOverlay,
  StationState,
  ZoneInput,
} from "@jetlag/map";
import type { MapAttributionEntry, MapPlayer } from "@jetlag/ui";
import type { HistoryItem } from "./questions.ts";

/** What the elimination shows, for the summary and the station marks. */
export interface EliminationView {
  readonly eliminated: MultiPoly;
  readonly candidates: MultiPoly;
  readonly stationStates: ReadonlyMap<string, StationState>;
  readonly remaining: { readonly remaining: number; readonly total: number };
  readonly eliminatedShare: number;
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
  /** `undefined` before seeking, or while the worker has no answer yet. */
  readonly elimination: EliminationView | undefined;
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

/** The map's settings in the Game tab: its layer list and its legend. */
export interface MapSettingsView {
  readonly state: GameMapSnapshot["kind"];
  readonly groups: readonly LayerGroup[];
  /** The layers that are on. */
  readonly visible: ReadonlySet<MapLayerId>;
  readonly legend: readonly LegendSection[];
}
