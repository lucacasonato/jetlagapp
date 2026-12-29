// The room a host is setting up (03 §4.2): state, defaults, the checks of each
// step and the request that creates it. Plain data and pure functions; the
// controller owns the changes over time.
import {
  DEFAULT_POSITION_RETENTION_DAYS,
  MAX_GAME_DAYS,
  MAX_POSITION_RETENTION_DAYS,
  MAX_ROTATIONS,
  ROOM_NAME_MAX,
  type RoomCreate,
  type RoomSize,
} from "@jetlag/api";
import { localeUnits } from "@jetlag/i18n";
import type { MapDeckInput } from "@jetlag/rules";
import { zTimeZone } from "@jetlag/time";
import {
  type DeckDraft,
  type DeckInputs,
  deckSettingsOf,
  deckTotal,
  STANDARD_DECK,
} from "./room-deck.ts";
import {
  type DayInput,
  evaluateHardOut,
  evaluateSchedule,
  type HardOutInput,
  type ScheduleResult,
} from "./room-schedule.ts";

export const STEP_IDS = ["map", "size", "rules", "schedule", "review"] as const;
export type StepName = (typeof STEP_IDS)[number];

export type Units = "metric" | "imperial";

/** The map and the version that the room will pin. */
export interface MapChoice {
  readonly mapId: string;
  readonly title: string;
  readonly versionId: string;
  readonly versionNumber: number;
  readonly publishedAt: Temporal.Instant;
  /** The author's own pick, if there is one. */
  readonly recommendedSize: RoomSize | null;
  /** The author marked this version as wrong. */
  readonly deprecated: boolean;
  /** From the version's stats, once they are read. */
  readonly stationCount?: number | undefined;
  /** What the version's facts say about the deck, once they are read. */
  readonly deckInput?: MapDeckInput | undefined;
}

export interface RoomDraft {
  readonly map: MapChoice | undefined;
  readonly confirmDeprecated: boolean;
  readonly name: string;
  readonly nameTouched: boolean;
  readonly size: RoomSize;
  readonly sizeTouched: boolean;
  readonly units: Units;
  readonly timeZone: string;
  readonly rotations: number;
  readonly expansion: boolean;
  readonly deck: DeckDraft;
  readonly announceEndGame: boolean;
  readonly inAppDice: boolean;
  readonly requireOfflinePack: boolean;
  readonly retentionDays: number;
  readonly playNow: boolean;
  readonly days: readonly DayInput[];
  readonly hardOut: HardOutInput;
}

/**
 * The locale's measurement system (03 §4.2 step 2): imperial for en-US,
 * metric for en-GB, en-AU and most of the world (`localeUnits`).
 */
export function unitsForLocale(locale: string): Units {
  return localeUnits(locale);
}

export function initialDraft(options: {
  /** The device's full locale (`en-GB`), for the units without a preference. */
  locale: string;
  /** The account's units preference, when known. */
  units?: Units | undefined;
  timeZone: string;
  expansionUnlocked: boolean;
}): RoomDraft {
  return {
    map: undefined,
    confirmDeprecated: false,
    name: "",
    nameTouched: false,
    size: "M",
    sizeTouched: false,
    // The host's preference first, else their device's measurement system.
    units: options.units ?? unitsForLocale(options.locale),
    timeZone: options.timeZone,
    rotations: 1,
    expansion: options.expansionUnlocked,
    deck: STANDARD_DECK,
    announceEndGame: false,
    inAppDice: true,
    requireOfflinePack: false,
    retentionDays: DEFAULT_POSITION_RETENTION_DAYS,
    playNow: false,
    days: [],
    hardOut: { enabled: false },
  };
}

/** The size the rules suggest for a number of stations (02 §1.7). */
export function sizeForStations(stations: number): RoomSize {
  if (stations >= 500) return "L";
  if (stations >= 100) return "M";
  return "S";
}

/** The size to start on: the author's pick, else what the station count says. */
export function suggestedSize(
  map: MapChoice | undefined,
): RoomSize | undefined {
  if (map === undefined) return undefined;
  if (map.stationCount !== undefined) return sizeForStations(map.stationCount);
  return map.recommendedSize ?? undefined;
}

export type ProblemCode =
  | "map_required"
  | "name_required"
  | "name_too_long"
  | "deprecated_unconfirmed"
  | "deck_empty"
  | "days_required"
  | "days_incomplete"
  | "hard_out_invalid";

export interface Problem {
  readonly step: StepName;
  readonly code: ProblemCode;
}

/** What the deck is worked out from. */
export function deckInputsOf(draft: RoomDraft): DeckInputs {
  return {
    expansion: draft.expansion,
    deck: draft.deck,
    map: draft.map?.deckInput,
  };
}

export function scheduleOf(draft: RoomDraft): ScheduleResult {
  return evaluateSchedule(draft.playNow ? [] : draft.days, draft.timeZone);
}

export function hardOutOf(draft: RoomDraft) {
  const schedule = scheduleOf(draft);
  return evaluateHardOut(
    draft.hardOut,
    draft.timeZone,
    schedule.days[0]?.startsAt,
  );
}

/** What blocks the room, in step order. Warnings are not problems. */
export function problemsOf(draft: RoomDraft): Problem[] {
  const found: Problem[] = [];
  if (draft.map === undefined) {
    found.push({ step: "map", code: "map_required" });
  } else if (draft.map.deprecated && !draft.confirmDeprecated) {
    found.push({ step: "map", code: "deprecated_unconfirmed" });
  }
  const name = draft.name.trim();
  if (name === "") found.push({ step: "map", code: "name_required" });
  else if (name.length > ROOM_NAME_MAX) {
    found.push({ step: "map", code: "name_too_long" });
  }
  if (deckTotal(deckInputsOf(draft)) === 0) {
    found.push({ step: "rules", code: "deck_empty" });
  }
  if (!draft.playNow) {
    const schedule = scheduleOf(draft);
    if (draft.days.length === 0) {
      found.push({ step: "schedule", code: "days_required" });
    } else if (!schedule.valid) {
      found.push({ step: "schedule", code: "days_incomplete" });
    }
  }
  if (draft.hardOut.enabled && hardOutOf(draft).problem !== undefined) {
    found.push({ step: "schedule", code: "hard_out_invalid" });
  }
  return found;
}

export function stepProblems(draft: RoomDraft, step: StepName): Problem[] {
  return problemsOf(draft).filter((problem) => problem.step === step);
}

export function canAddDay(draft: RoomDraft): boolean {
  return !draft.playNow && draft.days.length < MAX_GAME_DAYS;
}

export const LIMITS = {
  rotations: { min: 1, max: MAX_ROTATIONS },
  retention: { min: 0, max: MAX_POSITION_RETENTION_DAYS },
} as const;

/** The create request. Throws when `problemsOf` is not empty. */
export function toRoomCreate(draft: RoomDraft): RoomCreate {
  if (problemsOf(draft).length > 0 || draft.map === undefined) {
    throw new Error("The room has open problems.");
  }
  const schedule = scheduleOf(draft);
  const hardOut = draft.hardOut.enabled ? hardOutOf(draft).at ?? null : null;
  return {
    name: draft.name.trim(),
    mapVersionId: draft.map.versionId,
    size: draft.size,
    units: draft.units,
    timeZone: zTimeZone.parse(draft.timeZone),
    rotations: draft.rotations,
    expansion: draft.expansion,
    deck: deckSettingsOf(deckInputsOf(draft)),
    announceEndGameToSeekers: draft.announceEndGame,
    inAppDice: draft.inAppDice,
    requireOfflinePack: draft.requireOfflinePack,
    positionRetentionDays: draft.retentionDays,
    schedule: {
      days: schedule.days.map((day) => ({
        startsAt: day.startsAt!,
        endsAt: day.endsAt!,
      })),
      hardOutAt: hardOut,
      hardOutRunPolicy: "score_as_found",
    },
    ...(draft.confirmDeprecated && draft.map.deprecated
      ? { confirmDeprecated: true }
      : {}),
  };
}
