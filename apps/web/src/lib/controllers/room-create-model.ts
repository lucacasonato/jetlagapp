// From the state of the room-creation controller to what the view draws
// (V2-17). Pure: no clients, no timers. Every text is a catalog reference.
import type { PlayerMapView, RoomSize } from "@jetlag/api";
import {
  HIDING_PERIOD,
  HIDING_ZONE_RADIUS,
  lengthIn,
  MOVE_WINDOW,
  PHOTO_QUESTION_DEADLINE,
} from "@jetlag/rules";
import type { ChoiceOption, MsgRef } from "@jetlag/ui";
import type {
  DayModel,
  MapTab,
  RestModel,
  ReviewModel,
  RoomCreateModel,
  SizeCode,
  StepId,
  ZoneChoice,
} from "../../views/room-create/types.ts";
import { ref } from "../screens.ts";
import { userText } from "./user-text.ts";
import {
  builderModel,
  deckLine,
  deckTotal,
  type FilterId,
  ratioOf,
} from "./room-deck.ts";
import {
  canAddDay,
  deckInputsOf,
  hardOutOf,
  type MapChoice,
  type Problem,
  type ProblemCode,
  problemsOf,
  type RoomDraft,
  scheduleOf,
  STEP_IDS,
  suggestedSize,
} from "./room-draft.ts";
import {
  type DayProblemCode,
  type DayResult,
  type HardOutProblem,
  type Rest,
  type Wall,
  zoneOptions,
} from "./room-schedule.ts";

export interface MapList {
  items: readonly PlayerMapView[];
  loading: boolean;
  failed: boolean;
}

export interface RoomCreateState {
  draft: RoomDraft;
  step: number;
  wide: boolean;
  tab: MapTab;
  mine: MapList;
  gallery: MapList;
  /** A map named in the address, which may be in neither list. */
  extra: readonly PlayerMapView[];
  submitting: boolean;
  failure: MsgRef | undefined;
  locked: boolean;
  /** The deck builder is open. */
  deckOpen: boolean;
  deckFilters: readonly FilterId[];
  /** The host pressed Next or Create: show what is missing. */
  attempted: boolean;
  deviceZone: string;
}

const SIZES: readonly SizeCode[] = ["S", "M", "L"];
const SIZE_KEY: Record<RoomSize, string> = {
  S: "rooms.create.size.small",
  M: "rooms.create.size.medium",
  L: "rooms.create.size.large",
};
const SIZE_DESCRIPTION_KEY: Record<RoomSize, string> = {
  S: "rooms.create.size.smallDescription",
  M: "rooms.create.size.mediumDescription",
  L: "rooms.create.size.largeDescription",
};
const HARD_OUT_KEY: Record<HardOutProblem, string> = {
  required: "rooms.create.hardOut.required",
  gap: "rooms.create.hardOut.gap",
  ambiguous: "rooms.create.hardOut.ambiguous",
  before_first_day: "rooms.create.hardOut.beforeFirstDay",
};
const SIZE_NAME = { S: "small", M: "medium", L: "large" } as const;

const STEP_TITLE: Record<StepId, string> = {
  map: "rooms.create.step.map",
  size: "rooms.create.step.size",
  rules: "rooms.create.step.rules",
  schedule: "rooms.create.step.schedule",
  review: "rooms.create.step.review",
};

const PROBLEM_KEY: Record<ProblemCode, string> = {
  map_required: "rooms.create.problem.mapRequired",
  name_required: "rooms.create.problem.nameRequired",
  name_too_long: "rooms.create.problem.nameTooLong",
  deprecated_unconfirmed: "rooms.create.problem.deprecated",
  deck_empty: "rooms.create.problem.deckEmpty",
  days_required: "rooms.create.problem.daysRequired",
  days_incomplete: "rooms.create.problem.daysIncomplete",
  hard_out_invalid: "rooms.create.problem.hardOut",
};

const DAY_KEY: Record<DayProblemCode, string> = {
  required: "rooms.create.day.required",
  gap: "rooms.create.day.gap",
  ambiguous: "rooms.create.day.ambiguous",
  end_not_after_start: "rooms.create.day.endNotAfterStart",
  overlaps_previous: "rooms.create.day.overlaps",
};

export function allMaps(state: RoomCreateState): PlayerMapView[] {
  const seen = new Map<string, PlayerMapView>();
  for (
    const map of [...state.extra, ...state.mine.items, ...state.gallery.items]
  ) {
    if (!seen.has(map.id)) seen.set(map.id, map);
  }
  return [...seen.values()];
}

/** The version a new room pins: the newest one that is not deprecated, else the newest. */
export function choiceOf(map: PlayerMapView): MapChoice | undefined {
  const version = map.latestVersion;
  if (version === null) return undefined;
  return {
    mapId: map.id,
    title: map.title,
    versionId: version.id,
    versionNumber: version.number,
    publishedAt: version.publishedAt,
    recommendedSize: map.recommendedSize,
    deprecated: version.lifecycle === "deprecated",
  };
}

function mapOption(map: PlayerMapView): ChoiceOption {
  const version = map.latestVersion;
  return {
    value: map.id,
    label: userText(map.title),
    description: version === null
      ? ref("rooms.create.map.unpublished")
      : ref("rooms.create.map.version", {
        version: version.number,
        published: version.publishedAt,
      }),
    disabled: version === null,
  };
}

function choiceFor(
  zone: string,
  wall: Wall,
  chosen: "earlier" | "later" | undefined,
): ZoneChoice | undefined {
  void zone;
  return wall.kind === "ambiguous"
    ? { earlier: wall.earlier, later: wall.later, chosen }
    : undefined;
}

function dayModel(
  result: DayResult,
  index: number,
  zone: string,
  attempted: boolean,
  rest: Rest | undefined,
): DayModel {
  const errors: DayModel["errors"] = {};
  for (const problem of result.problems) {
    if (problem.code === "required" && !attempted) continue;
    errors[problem.field] ??= ref(DAY_KEY[problem.code]);
  }
  return {
    id: result.input.id,
    number: index + 1,
    date: result.input.date,
    start: result.input.start,
    end: result.input.end,
    errors,
    startChoice: choiceFor(zone, result.start, result.input.startChoice),
    endChoice: choiceFor(zone, result.end, result.input.endChoice),
    startsAt: result.startsAt,
    endsAt: result.endsAt,
    rest: rest === undefined ? undefined : restModel(rest),
  };
}

function restModel(rest: Rest): RestModel {
  return {
    key: `rest-${rest.after}`,
    duration: ref("rooms.create.rest.duration", { duration: rest.duration }),
    from: rest.from,
    to: rest.to,
    note: rest.dst !== undefined
      ? ref(
        rest.dst === "back"
          ? "rooms.create.rest.clocksBack"
          : "rooms.create.rest.clocksForward",
      )
      : rest.short
      ? ref("rooms.create.rest.short")
      : undefined,
    short: rest.short,
  };
}

function sizeOptions(units: RoomDraft["units"]): ChoiceOption[] {
  return SIZES.map((size) => ({
    value: size,
    label: ref(SIZE_KEY[size]),
    description: ref(SIZE_DESCRIPTION_KEY[size], {
      hiding: HIDING_PERIOD[size],
      radius: lengthIn(HIDING_ZONE_RADIUS[size], units),
    }),
  }));
}

/** The room as the summary components draw it. */
export function settingsView(
  draft: RoomDraft,
  latestVersion: number | undefined,
): RoomCreateModel["summary"] {
  const map = draft.map;
  if (map === undefined) return undefined;
  const schedule = scheduleOf(draft);
  const hardOut = draft.hardOut.enabled ? hardOutOf(draft).at : undefined;
  return {
    size: SIZE_NAME[draft.size],
    units: draft.units,
    timeZone: draft.timeZone,
    map: {
      name: userText(map.title),
      version: map.versionNumber,
      ...(latestVersion === undefined ? {} : { latestVersion }),
    },
    rotations: draft.rotations,
    expansion: draft.expansion,
    schedule: schedule.days.flatMap((day, index) =>
      day.startsAt === undefined || day.endsAt === undefined
        ? []
        : [{ index: index + 1, startsAt: day.startsAt, endsAt: day.endsAt }]
    ),
    hardOutAt: hardOut ?? null,
  };
}

function issueList(problems: readonly Problem[]): ReviewModel["issues"] {
  return problems.map((problem) => ({
    step: problem.step,
    text: ref(PROBLEM_KEY[problem.code]),
  }));
}

export function buildModel(state: RoomCreateState): RoomCreateModel {
  const { draft } = state;
  const stepIds: readonly StepId[] = STEP_IDS;
  const problems = problemsOf(draft);
  const maps = allMaps(state);
  const list = state.tab === "mine" ? state.mine : state.gallery;
  const shown = state.tab === "mine"
    ? [...state.extra.filter((m) => m.mine), ...state.mine.items]
    : list.items;
  const unique = [...new Map(shown.map((m) => [m.id, m])).values()];
  const selected = draft.map === undefined
    ? undefined
    : maps.find((map) => map.id === draft.map?.mapId);
  const newest = selected?.latestVersion?.number;

  const problem = (code: ProblemCode) =>
    state.attempted && problems.some((p) => p.code === code)
      ? ref(PROBLEM_KEY[code])
      : undefined;

  const suggestion = suggestedSize(draft.map);
  const schedule = scheduleOf(draft);
  const hard = hardOutOf(draft);
  const hardShown = draft.hardOut.enabled;
  const hardError = (field: "date" | "time") => {
    const found = hard.problem;
    if (!hardShown || found === undefined || found.field !== field) {
      return undefined;
    }
    if (found.code === "required" && !state.attempted) return undefined;
    return ref(HARD_OUT_KEY[found.code]);
  };
  const stationCount = draft.map?.stationCount;

  const steps = stepIds.map((id, index) => ({
    id,
    title: ref(STEP_TITLE[id]),
    ...(state.attempted && index < state.step &&
        problems.some((p) => p.step === id)
      ? { status: "error" as const }
      : {}),
  }));

  return {
    step: state.step,
    steps,
    stepIds,
    wide: state.wide,
    last: state.step === stepIds.length - 1,
    submitting: state.submitting,
    failure: state.failure,
    locked: state.locked,
    map: {
      tab: state.tab,
      options: unique.map(mapOption),
      selected: draft.map?.mapId,
      loading: list.loading,
      loadError: list.failed ? ref("rooms.create.map.loadError") : undefined,
      empty: !list.loading && !list.failed && unique.length === 0
        ? ref(
          state.tab === "mine"
            ? "rooms.create.map.emptyMine"
            : "rooms.create.map.emptyPublic",
        )
        : undefined,
      name: draft.name,
      nameError: problem("name_required") ?? problem("name_too_long"),
      mapError: problem("map_required") ?? problem("deprecated_unconfirmed"),
      pinned: draft.map === undefined
        ? undefined
        : ref("rooms.create.map.pinned", {
          version: draft.map.versionNumber,
          published: draft.map.publishedAt,
        }),
      deprecated: draft.map?.deprecated ?? false,
      confirmDeprecated: draft.confirmDeprecated,
    },
    size: {
      size: draft.size,
      sizes: sizeOptions(draft.units),
      units: draft.units,
      unitOptions: [
        { value: "metric", label: ref("lobby.room.units.metric") },
        { value: "imperial", label: ref("lobby.room.units.imperial") },
      ],
      suggestion: stationCount === undefined || suggestion === undefined
        ? undefined
        : ref("rooms.create.size.suggestion", {
          stations: stationCount,
          size: SIZE_NAME[suggestion],
        }),
      mismatch: suggestion !== undefined && suggestion !== draft.size
        ? ref("rooms.create.size.mismatch", { size: SIZE_NAME[suggestion] })
        : undefined,
      compare: SIZES.map((size) => ({
        size,
        label: ref(SIZE_KEY[size]),
        hiding: ref("rooms.create.compare.hiding", {
          value: HIDING_PERIOD[size],
        }),
        radius: ref("rooms.create.compare.radius", {
          value: lengthIn(HIDING_ZONE_RADIUS[size], draft.units),
        }),
        photo: ref("rooms.create.compare.photo", {
          value: PHOTO_QUESTION_DEADLINE[size],
        }),
        move: ref("rooms.create.compare.move", { value: MOVE_WINDOW[size] }),
      })),
    },
    rules: {
      rotations: draft.rotations,
      expansion: draft.expansion,
      announceEndGame: draft.announceEndGame,
      inAppDice: draft.inAppDice,
      requireOfflinePack: draft.requireOfflinePack,
      retentionDays: draft.retentionDays,
      deck: {
        line: deckLine(deckInputsOf(draft)),
        buckets: ratioOf(deckInputsOf(draft)),
        total: deckTotal(deckInputsOf(draft)),
        problem: problem("deck_empty"),
      },
    },
    schedule: {
      zone: draft.timeZone,
      viewerZone: state.deviceZone === draft.timeZone
        ? undefined
        : state.deviceZone,
      zones: zoneOptions(draft.timeZone).map((zone) => ({
        value: zone,
        label: userText(zone),
      })),
      playNow: draft.playNow,
      days: schedule.days.map((day, index) =>
        dayModel(
          day,
          index,
          draft.timeZone,
          state.attempted,
          schedule.rests.find((rest) => rest.after === index),
        )
      ),
      canAdd: canAddDay(draft),
      hardOut: {
        enabled: draft.hardOut.enabled,
        date: draft.hardOut.date,
        time: draft.hardOut.time,
        choice: hardShown
          ? choiceFor(draft.timeZone, hard.wall, draft.hardOut.choice)
          : undefined,
        at: hardShown ? hard.at : undefined,
        dateError: hardError("date"),
        timeError: hardError("time"),
      },
      problem: problem("days_required") ?? problem("days_incomplete"),
    },
    review: {
      name: draft.name.trim(),
      room: settingsView(draft, newest),
      deck: deckLine(deckInputsOf(draft)),
      retention: ref("rooms.create.retention.value", {
        count: draft.retentionDays,
      }),
      flags: [
        ref(
          draft.announceEndGame
            ? "rooms.create.review.announceOn"
            : "rooms.create.review.announceOff",
        ),
        ref(
          draft.inAppDice
            ? "rooms.create.review.diceOn"
            : "rooms.create.review.diceOff",
        ),
        ref(
          draft.requireOfflinePack
            ? "rooms.create.review.offlineOn"
            : "rooms.create.review.offlineOff",
        ),
      ],
      issues: issueList(problems),
    },
    deckBuilder: state.deckOpen
      ? builderModel(deckInputsOf(draft), state.deckFilters)
      : undefined,
    summary: settingsView(draft, newest),
    context: { units: draft.units, timeZone: draft.timeZone, size: draft.size },
  };
}
