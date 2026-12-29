// What the room-creation view draws and what it reports (V2-17). The view
// imports only this file and `@jetlag/ui`; the controller builds the model.
import type {
  ChoiceOption,
  DeckBucketModel,
  DeckBuilderActions,
  DeckBuilderModel,
  FlowStep,
  RoomSettingsView,
  TextContent,
} from "@jetlag/ui";

export type StepId = "map" | "size" | "rules" | "schedule" | "review";

export type SizeCode = "S" | "M" | "L";
export type UnitsCode = "metric" | "imperial";
export type MapTab = "mine" | "public";
export type Which = "earlier" | "later";
export type DayField = "date" | "start" | "end";

export interface MapStepModel {
  tab: MapTab;
  options: readonly ChoiceOption[];
  selected: string | undefined;
  loading: boolean;
  /** The list could not be read. */
  loadError: TextContent | undefined;
  empty: TextContent | undefined;
  name: string;
  nameError: TextContent | undefined;
  mapError: TextContent | undefined;
  /** The pinned version, as the host will see it in the lobby. */
  pinned: TextContent | undefined;
  /** The author marked the version as wrong: pinning it needs a yes. */
  deprecated: boolean;
  confirmDeprecated: boolean;
}

export interface SizeCompareRow {
  size: SizeCode;
  label: TextContent;
  hiding: TextContent;
  radius: TextContent;
  photo: TextContent;
  move: TextContent;
}

export interface SizeStepModel {
  size: SizeCode;
  sizes: readonly ChoiceOption[];
  units: UnitsCode;
  unitOptions: readonly ChoiceOption[];
  suggestion: TextContent | undefined;
  mismatch: TextContent | undefined;
  compare: readonly SizeCompareRow[];
}

/** The deck as the rules step shows it, before the builder is opened. */
export interface DeckLineModel {
  /** "Standard, 98 cards". */
  line: TextContent;
  buckets: readonly DeckBucketModel[];
  total: number;
  /** The deck cannot be used, once the host tried to go on. */
  problem: TextContent | undefined;
}

export interface RulesStepModel {
  rotations: number;
  expansion: boolean;
  announceEndGame: boolean;
  inAppDice: boolean;
  requireOfflinePack: boolean;
  retentionDays: number;
  deck: DeckLineModel;
}

export interface ZoneChoice {
  earlier: Temporal.ZonedDateTime;
  later: Temporal.ZonedDateTime;
  chosen: Which | undefined;
}

export interface DayModel {
  id: string;
  number: number;
  date: Temporal.PlainDate | undefined;
  start: Temporal.PlainTime | undefined;
  end: Temporal.PlainTime | undefined;
  errors: Partial<Record<DayField, TextContent>>;
  /** Set for a time that happens twice. */
  startChoice: ZoneChoice | undefined;
  endChoice: ZoneChoice | undefined;
  startsAt: Temporal.ZonedDateTime | undefined;
  endsAt: Temporal.ZonedDateTime | undefined;
  /** The rest between this day and the next, when both are complete. */
  rest: RestModel | undefined;
}

export interface RestModel {
  key: string;
  /** "Rest 12 h": the exact time between the two zoned times. */
  duration: TextContent;
  from: Temporal.ZonedDateTime;
  to: Temporal.ZonedDateTime;
  /** The recommendation or the clock change that matters. */
  note: TextContent | undefined;
  short: boolean;
}

export interface HardOutModel {
  enabled: boolean;
  date: Temporal.PlainDate | undefined;
  time: Temporal.PlainTime | undefined;
  choice: ZoneChoice | undefined;
  at: Temporal.ZonedDateTime | undefined;
  dateError: TextContent | undefined;
  timeError: TextContent | undefined;
}

export interface ScheduleStepModel {
  zone: string;
  /** The device's zone, when it differs from the room's: the times then show both. */
  viewerZone: string | undefined;
  zones: readonly ChoiceOption[];
  playNow: boolean;
  days: readonly DayModel[];
  /** "Add game day" is offered. */
  canAdd: boolean;
  hardOut: HardOutModel;
  problem: TextContent | undefined;
}

export interface ReviewModel {
  name: string;
  room: RoomSettingsView | undefined;
  deck: TextContent;
  retention: TextContent;
  flags: readonly TextContent[];
  /** Everything the host still has to fix, with the step to fix it on. */
  issues: readonly { step: StepId; text: TextContent }[];
}

export interface RoomCreateModel {
  step: number;
  steps: readonly FlowStep[];
  stepIds: readonly StepId[];
  /** One page of sections with a summary beside it, instead of one step at a time. */
  wide: boolean;
  /** "Create room" is the primary action of this step. */
  last: boolean;
  submitting: boolean;
  /** Creating failed. */
  failure: TextContent | undefined;
  /** The user has no base unlock: nothing can be created. */
  locked: boolean;
  map: MapStepModel;
  size: SizeStepModel;
  rules: RulesStepModel;
  schedule: ScheduleStepModel;
  review: ReviewModel;
  /** The deck builder, while it is open. It takes the place of the steps. */
  deckBuilder: DeckBuilderModel | undefined;
  /** The live summary of a wide layout. */
  summary: RoomSettingsView | undefined;
  /** Zone and units of the room being made, for the formatters below. */
  context: { units: UnitsCode; timeZone: string; size: SizeCode };
}

export interface RoomCreateActions {
  onMapTab(tab: MapTab): void;
  onSelectMap(id: string): void;
  onName(value: string): void;
  onConfirmDeprecated(value: boolean): void;
  onSize(size: SizeCode): void;
  onUnits(units: UnitsCode): void;
  onRotations(value: number): void;
  onExpansion(value: boolean): void;
  onAnnounceEndGame(value: boolean): void;
  onInAppDice(value: boolean): void;
  onRequireOfflinePack(value: boolean): void;
  onRetentionDays(value: number): void;
  onZone(zone: string): void;
  onPlayNow(value: boolean): void;
  onAddDay(): void;
  onRemoveDay(id: string): void;
  onDayDate(id: string, value: Temporal.PlainDate): void;
  onDayTime(
    id: string,
    field: "start" | "end",
    value: Temporal.PlainTime,
  ): void;
  onDayChoice(id: string, field: "start" | "end", which: Which): void;
  onHardOut(enabled: boolean): void;
  onHardOutDate(value: Temporal.PlainDate): void;
  onHardOutTime(value: Temporal.PlainTime): void;
  onHardOutChoice(which: Which): void;
  onDeckOpen(): void;
  /** The deck builder's own actions. `onDone` closes it. */
  deck: DeckBuilderActions;
  onGoTo(step: number): void;
  onBack(): void;
  onNext(): void;
  onCreate(): void;
  onExit(): void;
  onUnlock(): void;
}
