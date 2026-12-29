// What the map editor view takes (V2-17). The page makes it from the editor
// controller's model (`lib/controllers/map-editor.ts`, `map-draft.ts`).
import type {
  BasemapSource,
  MapScene,
  Position,
  TransitMode,
} from "@jetlag/map";
import type {
  BorderPartView,
  BoundaryResult,
  BoundarySearchState,
  BuildView,
  DraftSaveState,
  ExcludeReason,
  ExclusionView,
  MapAttributionEntry,
  MsgRef,
  PublishState,
  StationView,
  TransitSystemView,
  ValidationEntry,
} from "@jetlag/ui";

export const EDITOR_STEPS = [
  "basics",
  "border",
  "exclusions",
  "transit",
  "stations",
  "review",
] as const;
export type EditorStepId = (typeof EDITOR_STEPS)[number];

export type DraftGapId = "timeZone" | "border";

export interface MapEditorViewModel {
  readonly title: string;
  readonly description: string;
  /** The Geofabrik region the border builds from (Review shows it). */
  readonly region:
    | {
      readonly name: string;
      readonly parentName?: string | undefined;
      readonly bytes?: number | undefined;
      readonly capBytes: number;
      readonly overCap: boolean;
    }
    | undefined;
  readonly timeZone: string | undefined;
  readonly zones: readonly string[];
  readonly missing: readonly DraftGapId[];
  readonly saveState: DraftSaveState;
  readonly savedAt: Temporal.Instant | undefined;
  readonly canUndo: boolean;
  readonly canRedo: boolean;

  readonly parts: readonly BorderPartView[];
  readonly exclusions: readonly ExclusionView[];
  readonly stations: readonly StationView[];
  readonly systems: readonly TransitSystemView[];
  readonly modes: readonly TransitMode[];
  readonly stationCount: number | undefined;
  /** The stations of each line, for "Show on map". */
  readonly lineStations: ReadonlyMap<string, readonly string[]>;

  readonly scene: MapScene;
  readonly basemap: BasemapSource | null;
  readonly attribution: readonly MapAttributionEntry[];
  /**
   * The basemap is the hosted provider's world map (02 §2.2): there is no
   * build yet, and the author finds the area on it.
   */
  readonly basemapFallback: boolean;
  /** A build's (or a version's) map is drawn: stations and lines are known. */
  readonly hasMap: boolean;
  readonly mapLoading: boolean;

  /** The border step's place search. */
  readonly placeQuery: string;
  readonly placeSearch: BoundarySearchState;
  readonly places: readonly BoundaryResult[];

  readonly build: BuildView;
  /**
   * The statuses of the steps that show the build's map and of Review, from
   * the current build's state (`mapStepStatus`, `reviewStepStatus`).
   */
  readonly transitStatus: "none" | "ok" | "warning" | "error";
  readonly stationsStatus: "none" | "ok" | "warning" | "error";
  readonly reviewStatus: "none" | "ok" | "warning" | "error";
  /** Why "Build draft" is disabled: the first thing the draft lacks. */
  readonly buildBlocker: MsgRef | undefined;
  readonly entries: readonly ValidationEntry[];
  readonly building: boolean;
  readonly publishState: PublishState;
  readonly publishedVersion: number | undefined;
  readonly problem: MsgRef | undefined;
}

export interface MapEditorViewActions {
  back(): void;
  undo(): void;
  redo(): void;
  takeOver(): void;
  reload(): void;
  dismissProblem(): void;

  setTitle(title: string): void;
  setDescription(description: string): void;
  setTimeZone(zone: string): void;

  setBorder(parts: readonly BorderPartView[]): void;
  searchPlaces(query: string): void;
  addPlace(id: string, mode: "add" | "subtract"): void;
  setExclusions(zones: readonly ExclusionView[]): void;

  setMode(mode: TransitMode, on: boolean): void;
  setSystem(systemId: string, included: boolean): void;

  rename(id: string, name: string): void;
  include(id: string, included: boolean, reason?: ExcludeReason): void;
  merge(into: string, ids: readonly string[]): void;
  addStation(at: Position, name: string, modes: readonly TransitMode[]): void;
  duplicatesOf(id: string): readonly StationView[];

  build(): void;
  publish(changelog: string, acknowledged: ReadonlySet<number>): void;
  openVersions(): void;
}
