// The game-day schedule of a new room (03 §4.2 step 4, §8.6). Wall times are
// typed as a date and a time in the room zone and turned into
// `Temporal.ZonedDateTime` here. A time that does not exist (spring forward) or
// happens twice (fall back) is never moved by a default: the first is an error
// and the second asks which one is meant.
import { RECOMMENDED_REST_PERIOD } from "@jetlag/rules";

export type Choice = "earlier" | "later";

export type Wall =
  | { kind: "incomplete" }
  | { kind: "ok"; value: Temporal.ZonedDateTime }
  /** The wall time is skipped by a clock change. */
  | { kind: "gap" }
  /** The wall time happens twice. `chosen` is set once the host picked one. */
  | {
    kind: "ambiguous";
    earlier: Temporal.ZonedDateTime;
    later: Temporal.ZonedDateTime;
    chosen?: Temporal.ZonedDateTime;
  };

/** The zoned time for a date and a wall time, or why there is none. */
export function resolveWall(
  date: Temporal.PlainDate | undefined,
  time: Temporal.PlainTime | undefined,
  zone: string,
  choice?: Choice,
): Wall {
  if (date === undefined || time === undefined) return { kind: "incomplete" };
  const wall = date.toPlainDateTime(time);
  const earlier = wall.toZonedDateTime(zone, { disambiguation: "earlier" });
  const later = wall.toZonedDateTime(zone, { disambiguation: "later" });
  if (earlier.epochNanoseconds === later.epochNanoseconds) {
    return { kind: "ok", value: earlier };
  }
  // Two different instants: either both read as the wall time (it happens
  // twice) or neither does (it is skipped).
  const twice = earlier.toPlainDateTime().equals(wall) &&
    later.toPlainDateTime().equals(wall);
  if (!twice) return { kind: "gap" };
  const chosen = choice === undefined
    ? undefined
    : choice === "earlier"
    ? earlier
    : later;
  return chosen === undefined
    ? { kind: "ambiguous", earlier, later }
    : { kind: "ambiguous", earlier, later, chosen };
}

/** The zoned time if there is exactly one, else `undefined`. */
export function zonedOf(wall: Wall): Temporal.ZonedDateTime | undefined {
  if (wall.kind === "ok") return wall.value;
  if (wall.kind === "ambiguous") return wall.chosen;
  return undefined;
}

export interface DayInput {
  readonly id: string;
  readonly date?: Temporal.PlainDate | undefined;
  readonly start?: Temporal.PlainTime | undefined;
  readonly end?: Temporal.PlainTime | undefined;
  readonly startChoice?: Choice | undefined;
  readonly endChoice?: Choice | undefined;
}

export type DayField = "date" | "start" | "end";

/** What is wrong with one field. The screen maps each code to a message. */
export type DayProblemCode =
  | "required"
  | "gap"
  | "ambiguous"
  | "end_not_after_start"
  | "overlaps_previous";

export interface DayProblem {
  readonly field: DayField;
  readonly code: DayProblemCode;
}

export interface DayResult {
  readonly input: DayInput;
  readonly start: Wall;
  readonly end: Wall;
  readonly startsAt: Temporal.ZonedDateTime | undefined;
  readonly endsAt: Temporal.ZonedDateTime | undefined;
  readonly problems: readonly DayProblem[];
}

export type DstNote = "forward" | "back";

export interface Rest {
  /** Index of the day the rest follows. */
  readonly after: number;
  /** The exact time between the two zoned times. */
  readonly duration: Temporal.Duration;
  /** Shorter than the recommended rest. A warning, never an error. */
  readonly short: boolean;
  /** A clock change inside the rest. */
  readonly dst: DstNote | undefined;
  readonly from: Temporal.ZonedDateTime;
  readonly to: Temporal.ZonedDateTime;
}

export interface ScheduleResult {
  readonly days: readonly DayResult[];
  readonly rests: readonly Rest[];
  /** Whether every day is complete and in order. */
  readonly valid: boolean;
}

function dayResult(
  input: DayInput,
  zone: string,
  previous: DayResult | undefined,
): DayResult {
  const start = resolveWall(input.date, input.start, zone, input.startChoice);
  const end = resolveWall(input.date, input.end, zone, input.endChoice);
  const startsAt = zonedOf(start);
  const endsAt = zonedOf(end);
  const problems: DayProblem[] = [];
  if (input.date === undefined) {
    problems.push({ field: "date", code: "required" });
  }
  if (input.start === undefined) {
    problems.push({ field: "start", code: "required" });
  }
  if (input.end === undefined) {
    problems.push({ field: "end", code: "required" });
  }
  for (const [field, wall] of [["start", start], ["end", end]] as const) {
    if (wall.kind === "gap") problems.push({ field, code: "gap" });
    if (wall.kind === "ambiguous" && wall.chosen === undefined) {
      problems.push({ field, code: "ambiguous" });
    }
  }
  if (
    startsAt !== undefined && endsAt !== undefined &&
    Temporal.Instant.compare(endsAt.toInstant(), startsAt.toInstant()) <= 0
  ) {
    problems.push({ field: "end", code: "end_not_after_start" });
  }
  const before = previous?.endsAt;
  if (
    startsAt !== undefined && before !== undefined &&
    Temporal.Instant.compare(startsAt.toInstant(), before.toInstant()) < 0
  ) {
    problems.push({ field: "start", code: "overlaps_previous" });
  }
  return { input, start, end, startsAt, endsAt, problems };
}

/** Rests between days: exact durations, a warning below the recommendation. */
export function restsOf(days: readonly DayResult[]): Rest[] {
  const rests: Rest[] = [];
  for (let i = 0; i + 1 < days.length; i++) {
    const from = days[i]!.endsAt;
    const to = days[i + 1]!.startsAt;
    if (from === undefined || to === undefined) continue;
    const duration = from.toInstant().until(to.toInstant(), {
      largestUnit: "hour",
    });
    if (duration.sign < 0) continue;
    const change = to.offsetNanoseconds - from.offsetNanoseconds;
    rests.push({
      after: i,
      duration,
      short: Temporal.Duration.compare(duration, RECOMMENDED_REST_PERIOD) < 0,
      dst: change === 0 ? undefined : change > 0 ? "forward" : "back",
      from,
      to,
    });
  }
  return rests;
}

export function evaluateSchedule(
  inputs: readonly DayInput[],
  zone: string,
): ScheduleResult {
  const days: DayResult[] = [];
  for (const input of inputs) {
    days.push(dayResult(input, zone, days[days.length - 1]));
  }
  return {
    days,
    rests: restsOf(days),
    valid: days.every((day) => day.problems.length === 0),
  };
}

/** The day after the last one, for "Add game day": same times, next date. */
export function nextDay(
  id: string,
  previous: DayInput | undefined,
): DayInput {
  if (previous === undefined) return { id };
  return {
    id,
    ...(previous.date === undefined
      ? {}
      : { date: previous.date.add({ days: 1 }) }),
    ...(previous.start === undefined ? {} : { start: previous.start }),
    ...(previous.end === undefined ? {} : { end: previous.end }),
  };
}

export type HardOutProblem =
  | "required"
  | "gap"
  | "ambiguous"
  | "before_first_day";

export interface HardOutInput {
  readonly enabled: boolean;
  readonly date?: Temporal.PlainDate | undefined;
  readonly time?: Temporal.PlainTime | undefined;
  readonly choice?: Choice | undefined;
}

export interface HardOutResult {
  readonly wall: Wall;
  readonly at: Temporal.ZonedDateTime | undefined;
  readonly problem:
    | { field: "date" | "time"; code: HardOutProblem }
    | undefined;
}

/** The hard out must come after the first game day starts (as the lobby checks). */
export function evaluateHardOut(
  input: HardOutInput,
  zone: string,
  firstStart: Temporal.ZonedDateTime | undefined,
): HardOutResult {
  const wall = resolveWall(input.date, input.time, zone, input.choice);
  const at = zonedOf(wall);
  let problem: HardOutResult["problem"];
  if (input.date === undefined) problem = { field: "date", code: "required" };
  else if (input.time === undefined) {
    problem = { field: "time", code: "required" };
  } else if (wall.kind === "gap") problem = { field: "time", code: "gap" };
  else if (wall.kind === "ambiguous" && wall.chosen === undefined) {
    problem = { field: "time", code: "ambiguous" };
  } else if (
    at !== undefined && firstStart !== undefined &&
    Temporal.Instant.compare(at.toInstant(), firstStart.toInstant()) <= 0
  ) {
    problem = { field: "date", code: "before_first_day" };
  }
  return { wall, at, problem };
}

/** IANA zone names for the zone picker, with the current one always in. */
export function zoneOptions(current: string): string[] {
  const names = new Set<string>(
    (Intl as unknown as { supportedValuesOf?: (key: string) => string[] })
      .supportedValuesOf?.("timeZone") ?? [],
  );
  names.add(current);
  names.add("UTC");
  return [...names].sort((a, b) => a.localeCompare(b));
}
