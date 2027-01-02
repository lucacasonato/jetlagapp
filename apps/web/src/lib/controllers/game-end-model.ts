// What the end of a run and the end of the game show (03 §5.11, §5.12, §5.14,
// §5.15): the found claim, the run summary with its score, the planning break,
// the standings and the winner. Pure functions over the viewer's folded state.
// The state is what this viewer's streams carried, so a seeker's score is the
// public part until the run is revealed and nothing here reads what the viewer
// was not sent.
import { splitCards } from "@jetlag/client";
import {
  activeRun,
  BETWEEN_RUN_PLANNING_MAX,
  type CardInstance,
  CLAIM_AUTO_CONFIRM,
  clockStateOf,
  exclusionsOf,
  type PlayState,
  rankTeams,
  remaining,
  resolveDuplicates,
  type RunRecord,
  type RunResult,
  SCORE_DISPUTE_WINDOW,
  type Size,
  type Standings,
  type TeamId,
} from "@jetlag/rules";
import type {
  AwardLine,
  HandLine,
  PauseReason,
  RunEnding,
  ScoreBoardTeam,
  ScoreView,
} from "@jetlag/ui";
import { balance, scale, ZERO } from "@jetlag/time";
import type { GameTimer, ViewerRole } from "./game-model.ts";
import type { RoomFacts } from "./room-facts.ts";
import { TEAM_SLOTS, userText } from "./user-text.ts";

const cmp = Temporal.Duration.compare;

/** A stretch taken off the hider clock (the design system's own type is not exported). */
export interface PauseInterval {
  readonly start: Temporal.Instant;
  readonly end?: Temporal.Instant | undefined;
  readonly reason: PauseReason;
}

/** A countdown on the game clock. A stopped clock freezes what is left. */
function gameTimer(
  state: PlayState,
  kind: "planning" | "claim_auto_confirm",
  timer: { startedAt: Temporal.Instant; duration: Temporal.Duration },
  now: Temporal.Instant,
): GameTimer {
  const left = remaining(kind, timer, now, exclusionsOf(state.game));
  const clock = clockStateOf(state.game);
  if (clock !== null && clock !== "active") {
    const since = [...state.game.pauses, ...state.game.rests].map((p) =>
      "pausedAt" in p ? p.pausedAt : p.startedAt
    ).at(-1);
    return {
      deadline: now.add(left),
      startedAt: timer.startedAt,
      remainingAtPause: left,
      pausedAt: since ?? now,
    };
  }
  return { deadline: now.add(left), startedAt: timer.startedAt };
}

// ---------------------------------------------------------------------------
// The run as it ends

/** A found claim that waits for the other side. */
export interface ClaimView {
  /** Who made the claim, from the viewer's side. */
  readonly claimant: "own_side" | "other_side";
  /** When it stands without a dispute (01 §3.2). */
  readonly timer: GameTimer;
}

export interface EndView {
  /** The end game has begun. For seekers, only when the room announces it. */
  readonly endGameStarted: boolean;
  /** The hider declared the end game, or the server found seekers in the zone. */
  readonly endGameSource: "computed" | "hider_declared" | undefined;
  readonly claim: ClaimView | undefined;
  /** Found claims the other side did not confirm. */
  readonly disputes: number;
  /** The run is over and being scored. */
  readonly settling: boolean;
}

export function endViewOf(
  state: PlayState,
  role: ViewerRole,
  now: Temporal.Instant,
  announced: (runId: string) => boolean,
): EndView | undefined {
  const run = activeRun(state);
  if (run === undefined) return undefined;
  const mine = role === "hider" ? "hider_team" : "seeker_side";
  const claim = run.claim === null ? undefined : {
    claimant: run.claim.claimantSide === mine
      ? "own_side" as const
      : "other_side" as const,
    timer: gameTimer(state, "claim_auto_confirm", {
      startedAt: run.claim.at,
      duration: CLAIM_AUTO_CONFIRM.add(run.claim.graceExtension),
    }, now),
  };
  return {
    endGameStarted: run.endGame !== null || announced(run.id),
    endGameSource: run.endGame?.source,
    claim,
    disputes: run.disputes,
    settling: run.phase === "settlement",
  };
}

// ---------------------------------------------------------------------------
// The planning break

/** The planning countdown of a run, when it ends by itself. */
export function planningTimerOf(
  state: PlayState,
  run: RunRecord,
  now: Temporal.Instant,
): GameTimer | undefined {
  if (run.phase !== "planning" || !state.settings.planningAutoStart) {
    return undefined;
  }
  return gameTimer(state, "planning", {
    startedAt: run.planningStartedAt,
    duration: BETWEEN_RUN_PLANNING_MAX,
  }, now);
}

/** One place in the hiding order. */
export interface OrderEntry {
  /** 1-based. */
  readonly index: number;
  readonly team: string;
  /** The total of a scored run. */
  readonly total: Temporal.Duration | undefined;
  /** The run that is going now, or waits in planning. */
  readonly current: boolean;
}

export interface NextRunView {
  readonly index: number;
  readonly count: number;
  readonly team: string;
  /** The planning countdown, when it ends by itself. */
  readonly timer: GameTimer | undefined;
  readonly order: readonly OrderEntry[];
}

// ---------------------------------------------------------------------------
// Totals, summaries and the board

/** What a run is worth to its team: the total, or what a seeker can add up. */
export function totalOf(score: ScoreView): Temporal.Duration {
  return score.total ?? balance(score.base.add(score.awards));
}

const wholeSeconds = (d: Temporal.Duration): Temporal.Duration =>
  d.round({
    largestUnit: "hour",
    smallestUnit: "second",
    roundingMode: "trunc",
  });

const NOTHING: ScoreView = {
  hiderClock: ZERO,
  seventhSeal: ZERO,
  base: ZERO,
  awards: ZERO,
};

function scoreOfRun(run: RunRecord): ScoreView | undefined {
  if (run.scoring.score !== null) return run.scoring.score;
  return run.abortReason === "did_not_hide" ? NOTHING : undefined;
}

function endingOf(run: RunRecord): RunEnding {
  if (run.abortReason === "did_not_hide") return "didNotHide";
  switch (run.endReason) {
    case "sniped":
      return "sniped";
    case "hard_out":
      return "hardOut";
    default:
      return "found";
  }
}

/** The pauses, rests, Move windows and overdue answers taken off the clock. */
function pausesOf(state: PlayState, run: RunRecord): PauseInterval[] {
  const from = run.seekingStartedAt;
  const to = run.stoppedAt ?? run.endedAt;
  if (from === null || to === null) return [];
  const within = (start: Temporal.Instant, end: Temporal.Instant | null) =>
    Temporal.Instant.compare(start, to) < 0 &&
    (end === null || Temporal.Instant.compare(end, from) > 0);
  const out: PauseInterval[] = [];
  for (const p of state.game.pauses) {
    if (within(p.pausedAt, p.resumedAt)) {
      out.push({
        start: p.pausedAt,
        ...(p.resumedAt === null ? {} : { end: p.resumedAt }),
        reason: "game",
      });
    }
  }
  for (const r of state.game.rests) {
    if (within(r.startedAt, r.endedAt)) {
      out.push({
        start: r.startedAt,
        ...(r.endedAt === null ? {} : { end: r.endedAt }),
        reason: "rest",
      });
    }
  }
  for (const i of run.exclusions.moveWindows) {
    if (within(i.start, i.end)) {
      out.push({
        start: i.start,
        ...(i.end === null ? {} : { end: i.end }),
        reason: "move",
      });
    }
  }
  for (const i of run.exclusions.overdueQuestions) {
    if (within(i.start, i.end)) {
      out.push({
        start: i.start,
        ...(i.end === null ? {} : { end: i.end }),
        reason: "overdueQuestion",
      });
    }
  }
  return out.sort((a, b) => Temporal.Instant.compare(a.start, b.start));
}

/**
 * The cards of the hand that counted toward the score: fixed bonuses, the
 * percentage ones (a share of the base time, which they do not stack on) and
 * what each Duplicate copied. Empty while the hand is hidden from the viewer.
 */
export function handLinesOf(
  run: RunRecord,
  size: Size,
  score: ScoreView,
): HandLine[] {
  if (score.handBonus === undefined) return [];
  const { known } = splitCards(run.deck.hand);
  const lines: HandLine[] = [];
  const nameOf = (id: string) => ({ key: `card.${id}.name` });
  for (const { card, def } of known) {
    if (def.kind === "time_bonus" && def.value !== undefined) {
      lines.push({
        id: card.id,
        kind: "fixed",
        name: nameOf(def.id),
        value: (def.value as Record<Size, Temporal.Duration>)[size],
      });
    } else if (def.kind === "time_bonus_pct" && def.value !== undefined) {
      const percent = (def.value as { percent: number }).percent;
      lines.push({
        id: card.id,
        kind: "percent",
        name: nameOf(def.id),
        value: scale(score.base, percent / 100),
        percent,
      });
    }
  }
  const copies = resolveDuplicates(
    known.map((k) => k.card),
    size,
    score.base,
    run.scoring.assignments,
  );
  for (const copy of copies) {
    const copied = known.find((k) => k.card.id === copy.copiesCardId);
    const own = known.find((k) => k.card.id === copy.duplicateCardId);
    lines.push({
      id: copy.duplicateCardId,
      kind: "duplicate",
      name: nameOf(own?.def.id ?? "duplicate"),
      value: copy.value,
      ...(copied === undefined ? {} : { copies: nameOf(copied.def.id) }),
    });
  }
  return lines;
}

/** What only the events of the run can tell. */
export interface RunDetail {
  readonly ending: RunEnding;
  readonly score: ScoreView;
  /** The cards that counted, for the lines under the hand terms. */
  readonly hand: readonly HandLine[];
  readonly awards: readonly AwardLine[];
  readonly pauses: readonly PauseInterval[];
  readonly questionsAsked: number;
  readonly cursesCast: number;
  /** `RunRevealed` came: seekers may see the whole score. */
  readonly revealed: boolean;
  /** The dispute window closed. */
  readonly finalized: boolean;
  /** When it closes, while it is open. */
  readonly disputeUntil: Temporal.Instant | undefined;
}

export interface RunSummaryModel {
  readonly id: string;
  /** 1-based. */
  readonly index: number;
  readonly count: number;
  readonly team: string;
  /** What the run is worth to its team, in whole seconds. */
  readonly total: Temporal.Duration;
  /**
   * The breakdown. Missing when this device does not have the run's events: a
   * viewer who changes side starts from the new side's stream (05 §4.5), so
   * only the server's totals are left for the runs before.
   */
  readonly detail: RunDetail | undefined;
}

/** A run as the server's view of the game lists it. */
export interface ViewRun {
  readonly index: number;
  readonly teamId: string;
  /** The run's total, once it is scored. An ISO duration. */
  readonly score: string | null;
}

/** The id the rules give the run at `index` (0-based). */
export const runIdAt = (index: number): string => `run-${index + 1}`;

function detailOf(
  state: PlayState,
  run: RunRecord,
  now: Temporal.Instant,
  size: Size,
  kept: ReadonlyMap<string, readonly CardInstance[]>,
): RunDetail | undefined {
  const score = scoreOfRun(run);
  if (score === undefined) return undefined;
  const own = handLinesOf(run, size, score);
  const remembered = kept.get(run.id);
  const scored = run.phase === "scored" || run.phase === "aborted";
  const closes = run.scoring.score === null
    ? undefined
    : run.scoring.score.computedAt.add(SCORE_DISPUTE_WINDOW);
  const finalized = run.scoring.score?.finalizedAt != null;
  return {
    ending: endingOf(run),
    score,
    // A device that changed sides no longer has the cards: it kept them.
    hand: own.length > 0 || remembered === undefined ? own : handLinesOf(
      { ...run, deck: { ...run.deck, hand: remembered } },
      size,
      score,
    ),
    awards: run.scoring.awards.map((a) => ({
      id: a.id,
      source: a.source,
      amount: a.amount,
      status: a.status,
    })),
    pauses: pausesOf(state, run),
    questionsAsked: run.questions.length,
    cursesCast: run.curses.instances.length,
    revealed: scored,
    finalized,
    disputeUntil: !finalized && closes !== undefined &&
        Temporal.Instant.compare(closes, now) > 0
      ? closes
      : undefined,
  };
}

function teamLabel(facts: RoomFacts, id: string): string {
  return facts.teams.find((t) => t.id === id)?.name ?? "";
}

/**
 * The runs that have a result, oldest first. A run this device has the events
 * of is told from them; one it does not is told from the server's list.
 */
export function summariesOf(
  state: PlayState,
  facts: RoomFacts,
  count: number,
  viewRuns: readonly ViewRun[] = [],
  now: Temporal.Instant = Temporal.Now.instant(),
  kept: ReadonlyMap<string, readonly CardInstance[]> = new Map(),
): RunSummaryModel[] {
  const out: RunSummaryModel[] = [];
  for (let index = 0; index < count; index++) {
    // A viewer's runs start at the first one they were sent.
    const run = state.runs.find((r) => r.index === index);
    const detail = run === undefined || run.phase === "settlement"
      ? undefined
      : detailOf(state, run, now, facts.settings.size, kept);
    const known = viewRuns.find((r) => r.index === index);
    const total = detail !== undefined
      ? wholeSeconds(totalOf(detail.score))
      : known?.score != null
      ? wholeSeconds(Temporal.Duration.from(known.score))
      : undefined;
    if (total === undefined) continue;
    out.push({
      id: run?.id ?? runIdAt(index),
      index: index + 1,
      count,
      team: teamLabel(
        facts,
        run?.hiderTeamId ?? known?.teamId ??
          facts.hidingOrder[index % facts.hidingOrder.length] ?? "",
      ),
      total,
      detail,
    });
  }
  return out;
}

export interface BoardModel {
  readonly standings: Standings;
  readonly teams: readonly ScoreBoardTeam[];
}

export function boardOf(
  facts: RoomFacts,
  summaries: readonly RunSummaryModel[],
): BoardModel {
  const order = facts.hidingOrder as readonly TeamId[];
  const results: RunResult[] = summaries.map((s) => ({
    teamId: order[(s.index - 1) % order.length]!,
    total: s.total,
  }));
  const standings = rankTeams(order, results);
  const teams = order.map((id): ScoreBoardTeam => {
    const index = Math.max(0, facts.teams.findIndex((t) => t.id === id));
    const played = results.filter((r) => r.teamId === id).length;
    return {
      team: {
        id,
        name: userText(teamLabel(facts, id)),
        slot: TEAM_SLOTS[index % TEAM_SLOTS.length]!,
      },
      runsPlayed: played,
      runsRemaining: Math.max(0, facts.settings.rotations - played),
    };
  });
  return { standings, teams };
}

export function nextRunOf(
  state: PlayState,
  facts: RoomFacts,
  count: number,
  now: Temporal.Instant,
  summaries: readonly RunSummaryModel[],
): NextRunView | undefined {
  const run = activeRun(state);
  if (run === undefined) return undefined;
  const order = facts.hidingOrder;
  const entries: OrderEntry[] = Array.from({ length: count }, (_, i) => ({
    index: i + 1,
    team: teamLabel(facts, order[i % order.length] ?? ""),
    total: summaries.find((s) => s.index === i + 1)?.total,
    current: i === run.index,
  }));
  return {
    index: run.index + 1,
    count,
    team: teamLabel(facts, run.hiderTeamId),
    timer: planningTimerOf(state, run, now),
    order: entries,
  };
}

/** The result of a finished game (03 §5.15). */
export interface GameOverView {
  /** Every team of rank 1. More than one is a shared win. */
  readonly winners: readonly string[];
  /** The winners' best run. */
  readonly best: Temporal.Duration;
  /** The viewer's team is one of the winners. */
  readonly mine: boolean;
  /** The best of the teams that did not win, and how far behind it is. */
  readonly runnerUp:
    | {
      readonly team: string;
      readonly best: Temporal.Duration;
      readonly behind: Temporal.Duration;
    }
    | undefined;
}

/**
 * The one source of the winner: the standings the Game tab shows. `status` is
 * the server's word, for a viewer whose events end early.
 */
export function gameOverOf(
  state: PlayState,
  facts: RoomFacts,
  board: BoardModel,
  status: PlayState["game"]["status"] | undefined,
): GameOverView | undefined {
  if (!hasEnded(state, status)) return undefined;
  const top = board.standings.teams.find((t) => t.rank === 1);
  if (top === undefined || cmp(top.best, ZERO) === 0) return undefined;
  const mine = facts.members.find((m) => m.membershipId === facts.viewer)
    ?.teamId;
  const second = board.standings.teams.find((t) => t.rank > 1);
  return {
    winners: board.standings.winners.map((id) => teamLabel(facts, id)),
    best: top.best,
    mine: mine != null &&
      board.standings.winners.some((id) => String(id) === mine),
    runnerUp: second === undefined ? undefined : {
      team: teamLabel(facts, second.teamId),
      best: second.best,
      behind: top.best.subtract(second.best).round({ largestUnit: "hour" }),
    },
  };
}

/** The game is over, by the events or by the server's word. */
export function hasEnded(
  state: PlayState,
  status: PlayState["game"]["status"] | undefined,
): boolean {
  return state.game.status === "completed" || status === "completed";
}
