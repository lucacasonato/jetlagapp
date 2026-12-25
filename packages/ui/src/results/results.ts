// Scores, standings and the run timeline as the results components show them
// (04 §5.9.11, §5.6). Pure functions. The numbers come from the rules and are
// never recomputed here; this file only decides what a viewer may see and in
// which order to show it.

import {
  type AwardSource,
  type BonusAward,
  gameVisibility,
  type ProjectedEvent,
  type RunScore,
  SCORE_TERMS,
  type ScoreTerm,
  showSeconds,
  type Standings,
  type TeamStanding,
  tinyHomeBonus,
  type Visibility,
} from "@jetlag/rules";
import { balance, ZERO } from "@jetlag/time";
import type { IconName } from "@jetlag/tokens";
import type { ViewerRole } from "../context/game.ts";
import type { TeamView } from "../game/game.ts";
import type { TextContent } from "../msg.ts";

const cmp = Temporal.Duration.compare;
const SECOND = {
  largestUnit: "hour",
  smallestUnit: "second",
  roundingMode: "trunc",
} as const;
const MINUTE = {
  largestUnit: "hour",
  smallestUnit: "minute",
  roundingMode: "trunc",
} as const;

/** Whole seconds, cut off the way the rules cut the total. */
export const wholeSeconds = (d: Temporal.Duration): Temporal.Duration =>
  d.round(SECOND);

/** Whole minutes, cut off, for a standings board that does not need seconds. */
export const wholeMinutes = (d: Temporal.Duration): Temporal.Duration =>
  d.round(MINUTE);

// ---------------------------------------------------------------------------
// The score

export type ScoreTermId = ScoreTerm["term"];

/** What anyone sees of a run's score before the reveal (01 §9). */
export type PublicScore = Pick<
  RunScore,
  "hiderClock" | "seventhSeal" | "base" | "awards"
>;

/** What only the hider's side sees before the reveal. */
export type HandScore = Pick<
  RunScore,
  | "handFixed"
  | "handPct"
  | "duplicate"
  | "tinyMultiplier"
  | "handBonus"
  | "total"
>;

/**
 * A score as one viewer received it. Seekers get the public part until the
 * run is revealed, so the hand terms are optional: they are not there.
 */
export type ScoreView = PublicScore & Partial<HandScore>;

/** Whether this score has no hand terms: the viewer may not see them yet. */
export const handHidden = (score: ScoreView): boolean =>
  score.handBonus === undefined;

/**
 * The score a viewer may see. The hider's side sees all of it. Everyone else
 * sees the public part until the run is revealed, whatever was passed in
 * (privacy review, 04 §6.7). The public part is picked field by field.
 */
export function visibleScore(
  viewer: ViewerRole,
  revealed: boolean,
  score: ScoreView,
): ScoreView {
  if (viewer === "hider" || revealed) return score;
  return {
    hiderClock: score.hiderClock,
    seventhSeal: score.seventhSeal,
    base: score.base,
    awards: score.awards,
  };
}

/** The total, or what the viewer can add up without the hand: H + S + A. */
export function scoreTotal(score: ScoreView): Temporal.Duration {
  return score.total ?? wholeSeconds(balance(score.base.add(score.awards)));
}

function termValue(
  score: ScoreView,
  term: ScoreTermId,
): Temporal.Duration | number | undefined {
  if (term === "total") return scoreTotal(score);
  return score[term];
}

const sameValue = (
  a: Temporal.Duration | number | undefined,
  b: Temporal.Duration | number | undefined,
): boolean => {
  if (a === undefined || b === undefined) return a === b;
  if (typeof a === "number" || typeof b === "number") return a === b;
  return cmp(wholeSeconds(a), wholeSeconds(b)) === 0;
};

/** One row of the breakdown: a term of the rules' formula, in order. */
export interface BreakdownRow {
  readonly term: ScoreTermId;
  readonly symbol: ScoreTerm["symbol"];
  readonly role: ScoreTerm["role"];
  readonly group: ScoreTerm["group"];
  /** A time, or the factor of `tinyMultiplier`. `undefined`: hidden from this viewer. */
  readonly value: Temporal.Duration | number | undefined;
  /** The value before a correction, when it changed. */
  readonly was?: Temporal.Duration | number | undefined;
  /** The total without the hand bonus, shown as "so far". */
  readonly partial: boolean;
}

export interface BreakdownOptions {
  /** The score before a correction. */
  readonly previous?: ScoreView | undefined;
  /** Keep terms that are zero. */
  readonly showAll?: boolean | undefined;
}

const isZero = (v: Temporal.Duration | number | undefined): boolean =>
  v === undefined || (typeof v === "number" ? v === 1 : v.sign === 0);

/**
 * The rows of the breakdown. They are the terms of `SCORE_TERMS`, in its
 * order. Terms that are zero are left out unless they changed in a
 * correction, and the hand terms collapse into one hidden row when the viewer
 * has no hand.
 */
export function breakdownRows(
  score: ScoreView,
  options: BreakdownOptions = {},
): BreakdownRow[] {
  const { previous, showAll = false } = options;
  const hidden = handHidden(score);
  const rows: BreakdownRow[] = [];
  const sealed = isZero(score.seventhSeal) &&
    (previous === undefined || isZero(previous.seventhSeal));
  for (const term of SCORE_TERMS) {
    const id = term.term;
    if (hidden && term.group === "hand" && id !== "handBonus") continue;
    const value = hidden && id === "handBonus"
      ? undefined
      : termValue(score, id);
    const before = previous === undefined ? undefined : termValue(previous, id);
    const changed = previous !== undefined &&
      !(hidden && term.group === "hand") && !sameValue(value, before);
    if (!showAll && !changed) {
      const optional = id !== "hiderClock" && id !== "total" &&
        !(hidden && id === "handBonus");
      if (optional && isZero(value)) continue;
      // The base equals the hiding time when there is no Seventh Seal.
      if (id === "base" && sealed) continue;
    }
    rows.push({
      term: id,
      symbol: term.symbol,
      role: term.role,
      group: term.group,
      value,
      ...(changed ? { was: before } : {}),
      partial: id === "total" && hidden,
    });
  }
  return rows;
}

/** The change a correction made to the total, signed. */
export function totalChange(
  now: ScoreView,
  previous: ScoreView,
): {
  readonly direction: "up" | "down" | "same";
  readonly delta: Temporal.Duration;
} {
  const diff = wholeSeconds(scoreTotal(now)).subtract(
    wholeSeconds(scoreTotal(previous)),
  );
  const sign = cmp(diff, ZERO);
  return {
    direction: sign > 0 ? "up" : sign < 0 ? "down" : "same",
    delta: balance(sign < 0 ? diff.negated() : diff),
  };
}

/** The Tiny Home casts behind a multiplier. */
export function tinyCasts(multiplier: number): number {
  return Math.max(0, Math.round((multiplier - 1) / tinyHomeBonus()));
}

export const HAND_LINE_KINDS = ["fixed", "percent", "duplicate"] as const;
export type HandLineKind = (typeof HAND_LINE_KINDS)[number];

/** A card of the hand that counted toward the score. */
export interface HandLine {
  readonly id: string;
  readonly kind: HandLineKind;
  readonly name: TextContent;
  /** What the card is worth. */
  readonly value: Temporal.Duration;
  /** Percentage cards: the share of the base time, such as 10. */
  readonly percent?: number | undefined;
  /** A Duplicate: the card it copies. Without one it is worth nothing. */
  readonly copies?: TextContent | undefined;
}

/** An award, with the name the screen gives it. */
export interface AwardLine {
  readonly id: string;
  readonly source: AwardSource;
  readonly amount: Temporal.Duration;
  readonly status: BonusAward["status"];
  readonly label?: TextContent | undefined;
}

/** The awards that count: awarded, not Seventh Seal, and the Seventh Seals. */
export function splitAwards(
  awards: readonly AwardLine[],
): {
  readonly seals: readonly AwardLine[];
  readonly other: readonly AwardLine[];
} {
  const counted = awards.filter((a) => a.status === "awarded");
  return {
    seals: counted.filter((a) => a.source.kind === "seventh_seal"),
    other: counted.filter((a) => a.source.kind !== "seventh_seal"),
  };
}

export const AWARD_KEYS: Readonly<Record<AwardSource["kind"], string>> = {
  time_trap: "game.score.award.timeTrap",
  curse_penalty: "game.score.award.cursePenalty",
  seventh_seal: "game.score.award.sealCast",
};

export const TERM_KEYS: Readonly<Record<ScoreTermId, string>> = {
  hiderClock: "game.score.term.hiderClock",
  seventhSeal: "game.score.term.seventhSeal",
  base: "game.score.term.base",
  handFixed: "game.score.term.handFixed",
  handPct: "game.score.term.handPct",
  duplicate: "game.score.term.duplicate",
  tinyMultiplier: "game.score.term.tinyMultiplier",
  handBonus: "game.score.term.handBonus",
  awards: "game.score.term.awards",
  total: "game.score.term.total",
};

export const RUN_ENDINGS = [
  "found",
  "sniped",
  "hardOut",
  "didNotHide",
] as const;
/** How a run ended (01 §3.8, §5.5.2, E-37). */
export type RunEnding = (typeof RUN_ENDINGS)[number];

export const ENDING_KEYS: Readonly<Record<RunEnding, string>> = {
  found: "game.runSummary.ending.found",
  sniped: "game.runSummary.ending.sniped",
  hardOut: "game.runSummary.ending.hardOut",
  didNotHide: "game.runSummary.ending.didNotHide",
};

export const ENDING_NOTE_KEYS: Readonly<Record<RunEnding, string | undefined>> =
  {
    found: undefined,
    sniped: "game.runSummary.note.sniped",
    hardOut: "game.runSummary.note.hardOut",
    didNotHide: "game.runSummary.note.didNotHide",
  };

// ---------------------------------------------------------------------------
// The score board

/** A team on the board, and how many of its runs are done. */
export interface ScoreBoardTeam {
  readonly team: TeamView;
  readonly runsPlayed: number;
  readonly runsRemaining: number;
}

/** The run that is going now: only the public part of its score. */
export interface InProgressRun {
  readonly teamId: string;
  /** H + S + the public awards (`publicRunScore`). */
  readonly soFar: Temporal.Duration;
  /** The hand bonus. Only the hider's side sees it; others get it dropped. */
  readonly handBonus?: Temporal.Duration | undefined;
}

export type TimePrecision = "minute" | "second";

export interface ScoreBoardRow {
  readonly team: TeamView;
  readonly rank: number;
  /** Shares its rank with another team. */
  readonly tied: boolean;
  /** Same best run as a neighbour, ranked apart by the second run. */
  readonly tiebreak: boolean;
  readonly best: Temporal.Duration;
  readonly second: Temporal.Duration | undefined;
  readonly scored: boolean;
  readonly winner: boolean;
  readonly runsPlayed: number;
  readonly runsRemaining: number;
  readonly inProgress: {
    readonly soFar: Temporal.Duration;
    readonly handBonus?: Temporal.Duration;
  } | undefined;
}

export interface ScoreBoardModel {
  readonly rows: readonly ScoreBoardRow[];
  /** More than one team won. */
  readonly sharedWin: boolean;
  readonly precision: TimePrecision;
}

export interface ScoreBoardOptions {
  readonly viewer: ViewerRole;
  readonly gameEnded: boolean;
  readonly inProgress?: InProgressRun | undefined;
  /** Seconds always, for a board where the gap is small. Default: from the rules. */
  readonly precision?: TimePrecision | undefined;
}

/**
 * The rows of the board, in the order the rules ranked the teams (best run,
 * then second run). The run in progress is shown as its public part; its hand
 * bonus reaches the row only for the hider.
 */
export function scoreBoardModel(
  standings: Standings,
  teams: readonly ScoreBoardTeam[],
  options: ScoreBoardOptions,
): ScoreBoardModel {
  const byId = new Map(teams.map((entry) => [entry.team.id, entry]));
  const listed = standings.teams.flatMap((standing: TeamStanding) => {
    const entry = byId.get(String(standing.teamId));
    return entry === undefined ? [] : [{ standing, entry }];
  });
  const rows = listed.map(({ standing, entry }, index): ScoreBoardRow => {
    const neighbours = [listed[index - 1], listed[index + 1]].flatMap((n) =>
      n === undefined ? [] : [n.standing]
    );
    const scored = standing.totals.length > 0;
    const live = options.inProgress?.teamId === entry.team.id
      ? options.inProgress
      : undefined;
    const bonus = options.viewer === "hider" ? live?.handBonus : undefined;
    return {
      team: entry.team,
      rank: standing.rank,
      tied: scored && neighbours.some((n) => n.rank === standing.rank),
      tiebreak: scored &&
        neighbours.some((n) =>
          n.rank !== standing.rank && cmp(n.best, standing.best) === 0
        ),
      best: standing.best,
      second: standing.totals.length > 1 ? standing.second : undefined,
      scored,
      winner: options.gameEnded && scored &&
        standings.winners.includes(standing.teamId),
      runsPlayed: entry.runsPlayed,
      runsRemaining: entry.runsRemaining,
      inProgress: live === undefined ? undefined : {
        soFar: live.soFar,
        ...(bonus === undefined ? {} : { handBonus: bonus }),
      },
    };
  });
  return {
    rows,
    sharedWin: options.gameEnded && standings.winners.length > 1,
    precision: options.precision ??
      (showSeconds(standings) || rows.some((r) => r.tied || r.tiebreak)
        ? "second"
        : "minute"),
  };
}

/** A total cut to what the board shows. */
export const boardTime = (
  d: Temporal.Duration,
  precision: TimePrecision,
): Temporal.Duration =>
  precision === "minute" ? wholeMinutes(d) : wholeSeconds(d);

// ---------------------------------------------------------------------------
// The timeline

export const TIMELINE_KINDS = [
  "hidingStarted",
  "seekingStarted",
  "stationRevealed",
  "endGameAnnounced",
  "endGameStarted",
  "questionAsked",
  "questionAnswered",
  "questionVetoed",
  "questionRandomized",
  "curseCast",
  "curseEnded",
  "paused",
  "move",
  "timeTrap",
  "foundClaimed",
  "found",
  "sniped",
  "hardOut",
  "aborted",
  "scored",
  "rescored",
  "revealed",
] as const;
export type TimelineKind = (typeof TIMELINE_KINDS)[number];

export const QUESTION_CATEGORIES = [
  "radar",
  "thermometer",
  "matching",
  "measuring",
  "photo",
  "tentacle",
] as const;
export type TimelineCategory = (typeof QUESTION_CATEGORIES)[number];

export const TIMELINE_KIND_KEYS: Readonly<Record<TimelineKind, string>> = {
  hidingStarted: "game.timeline.kind.hidingStarted",
  seekingStarted: "game.timeline.kind.seekingStarted",
  stationRevealed: "game.timeline.kind.stationRevealed",
  endGameAnnounced: "game.timeline.kind.endGameAnnounced",
  endGameStarted: "game.timeline.kind.endGameStarted",
  questionAsked: "game.timeline.kind.questionAsked",
  questionAnswered: "game.timeline.kind.questionAnswered",
  questionVetoed: "game.timeline.kind.questionVetoed",
  questionRandomized: "game.timeline.kind.questionRandomized",
  curseCast: "game.timeline.kind.curseCast",
  curseEnded: "game.timeline.kind.curseEnded",
  paused: "game.timeline.kind.paused",
  move: "game.timeline.kind.move",
  timeTrap: "game.timeline.kind.timeTrap",
  foundClaimed: "game.timeline.kind.foundClaimed",
  found: "game.timeline.kind.found",
  sniped: "game.timeline.kind.sniped",
  hardOut: "game.timeline.kind.hardOut",
  aborted: "game.timeline.kind.aborted",
  scored: "game.timeline.kind.scored",
  rescored: "game.timeline.kind.rescored",
  revealed: "game.timeline.kind.revealed",
};

export const TIMELINE_CATEGORY_KEYS: Readonly<
  Record<TimelineCategory, string>
> = {
  radar: "game.timeline.category.radar",
  thermometer: "game.timeline.category.thermometer",
  matching: "game.timeline.category.matching",
  measuring: "game.timeline.category.measuring",
  photo: "game.timeline.category.photo",
  tentacle: "game.timeline.category.tentacle",
};

const CATEGORY_ICONS: Readonly<Record<TimelineCategory, IconName>> = {
  radar: "category.radar",
  thermometer: "category.thermometer",
  matching: "category.matching",
  measuring: "category.measuring",
  photo: "category.photo",
  tentacle: "category.tentacle",
};

/** The events the timeline shows, by event type. Others are left out. */
const SHOWN: Readonly<Record<string, { kind: TimelineKind; icon: IconName }>> =
  {
    HidingPeriodStarted: { kind: "hidingStarted", icon: "time.hourglass" },
    HidingPeriodEnded: { kind: "seekingStarted", icon: "time.clock" },
    HiderStationDeclared: { kind: "stationRevealed", icon: "ui.locationPin" },
    EndGameAnnounced: { kind: "endGameAnnounced", icon: "ui.warning" },
    EndGameStarted: { kind: "endGameStarted", icon: "ui.warning" },
    QuestionAsked: { kind: "questionAsked", icon: "ui.info" },
    QuestionAnswered: { kind: "questionAnswered", icon: "ui.check" },
    QuestionVetoed: { kind: "questionVetoed", icon: "ui.close" },
    QuestionRandomized: { kind: "questionRandomized", icon: "ui.info" },
    CurseCast: { kind: "curseCast", icon: "card.curse" },
    CurseEnded: { kind: "curseEnded", icon: "card.curse" },
    GamePaused: { kind: "paused", icon: "time.pause" },
    MoveStarted: { kind: "move", icon: "card.powerup" },
    TimeTrapTriggered: { kind: "timeTrap", icon: "card.timeBonus" },
    HiderFoundClaimed: { kind: "foundClaimed", icon: "game.flag" },
    HiderFoundConfirmed: { kind: "found", icon: "game.flag" },
    RunSniped: { kind: "sniped", icon: "game.flag" },
    RunHardOutSettled: { kind: "hardOut", icon: "time.hourglass" },
    RunAborted: { kind: "aborted", icon: "ui.error" },
    RunScored: { kind: "scored", icon: "game.trophy" },
    RunRevealed: { kind: "revealed", icon: "game.eye" },
  };

/** The events that close another entry instead of getting their own. */
const CLOSERS: Readonly<Record<string, string>> = {
  GameResumed: "GamePaused",
  MoveEnded: "MoveStarted",
};

export interface TimelineEntry {
  readonly id: string;
  readonly kind: TimelineKind;
  readonly icon: IconName;
  readonly at: Temporal.Instant;
  /** Time since the start of the timeline. */
  readonly offset: Temporal.Duration;
  /** How long a pause or Move window lasted. */
  readonly length: Temporal.Duration | undefined;
  /** A pause or Move window that has not ended. */
  readonly ongoing: boolean;
  readonly category: TimelineCategory | undefined;
  /** Hidden until the reveal made it public. */
  readonly revealed: boolean;
}

type EventRules = Readonly<
  Record<string, {
    readonly visibility: Visibility;
    readonly visibilityWhen?: ((payload: never) => Visibility) | undefined;
  }>
>;

/** Who the rules say may see an event in full, from the registry. */
function declaredVisibility(event: ProjectedEvent): Visibility | undefined {
  const rules = gameVisibility.rules as unknown as EventRules;
  if (!Object.hasOwn(rules, event.type)) return undefined;
  const rule = rules[event.type]!;
  return rule.visibilityWhen?.(event.payload as never) ?? rule.visibility;
}

/**
 * Whether an event may be in this viewer's timeline. The rules' projection
 * already withholds what a viewer may not see, and this checks it again: an
 * event in its full form that is not public (and not for the seeker side, for
 * a seeker) is dropped, so a stream that was projected wrongly cannot show
 * hider-only events before the reveal. Redacted and revealed forms are what
 * the rules chose to send, and pass.
 */
export function mayShow(event: ProjectedEvent, viewer: ViewerRole): boolean {
  if (viewer === "hider" || event.view !== "full") return true;
  const declared = declaredVisibility(event);
  return declared === "public" ||
    (viewer === "seeker" && declared === "seeker_side");
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null;

function categoryOf(event: ProjectedEvent): TimelineCategory | undefined {
  if (event.view !== "full" && event.view !== "revealed") return undefined;
  const value = isRecord(event.payload) ? event.payload["category"] : undefined;
  return QUESTION_CATEGORIES.find((c) => c === value);
}

function versionOf(event: ProjectedEvent): number {
  const value = isRecord(event.payload) ? event.payload["version"] : undefined;
  return typeof value === "number" ? value : 1;
}

export interface TimelineOptions {
  readonly viewer: ViewerRole;
  /** Where offsets start. Default: the first event shown. */
  readonly startedAt?: Temporal.Instant | undefined;
}

/**
 * The entries of a run's timeline, in event order. A pause or Move window is
 * one entry with its length. A score that only has its public part (the
 * redacted form) is left out, because the reveal sends the full one.
 */
export function timelineEntries(
  events: readonly ProjectedEvent[],
  options: TimelineOptions,
): TimelineEntry[] {
  const sorted = events.filter((e) => mayShow(e, options.viewer)).toSorted((
    a,
    b,
  ) => a.seq - b.seq);
  const open = new Map<string, { index: number; at: Temporal.Instant }>();
  const drafts: Array<Omit<TimelineEntry, "offset">> = [];
  for (const event of sorted) {
    const opened = CLOSERS[event.type];
    if (opened !== undefined) {
      const start = open.get(opened);
      const draft = start === undefined ? undefined : drafts[start.index];
      if (start !== undefined && draft !== undefined) {
        drafts[start.index] = {
          ...draft,
          length: wholeSeconds(event.at.since(start.at)),
          ongoing: false,
        };
        open.delete(opened);
      }
      continue;
    }
    const shown = SHOWN[event.type];
    if (shown === undefined) continue;
    if (event.type === "RunScored" && event.view === "redacted") continue;
    const category = shown.kind === "questionAsked"
      ? categoryOf(event)
      : undefined;
    const starts = event.type === "GamePaused" || event.type === "MoveStarted";
    if (starts) open.set(event.type, { index: drafts.length, at: event.at });
    drafts.push({
      id: `${event.seq}`,
      kind: event.type === "RunScored" && versionOf(event) > 1
        ? "rescored"
        : shown.kind,
      icon: category === undefined ? shown.icon : CATEGORY_ICONS[category],
      at: event.at,
      length: undefined,
      ongoing: starts,
      category,
      revealed: event.view === "revealed",
    });
  }
  const startedAt = options.startedAt ?? drafts[0]?.at;
  return drafts.map((draft) => ({
    ...draft,
    offset: startedAt === undefined ||
        Temporal.Instant.compare(draft.at, startedAt) < 0
      ? ZERO
      : wholeSeconds(draft.at.since(startedAt)),
  }));
}
