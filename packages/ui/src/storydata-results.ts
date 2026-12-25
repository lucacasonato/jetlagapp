// Shared data for the DS-12 stories and tests: scores computed by the rules'
// own formula, standings ranked by the rules, and a run's events as the rules'
// projection gives them to each side. Call these from a story's render, not at
// module load, because the fixtures use Temporal.

import {
  claimFound,
  confirmFound,
  declareStation,
  detectEndGame,
  endHidingPeriod,
  gameState,
  type GameStep,
  makeGame,
  makeRoom,
  pauseGame,
  roam,
  scoreRun,
  startGame,
  startHiding,
  type TeamColorSlot,
} from "@jetlag/fixtures";
import { resultsMessages } from "@jetlag/fixtures/messages";
import {
  type AwardId,
  type BonusAward,
  type CardId,
  type CardInstance,
  computeRunScore,
  gameVisibility,
  type Id,
  NO_REVEALS,
  type ProjectedEvent,
  rankTeams,
  type RevealState,
  type RunId,
  type RunScore,
  type Standings,
  standingsOf,
  type TeamId,
  type Viewer,
} from "@jetlag/rules";
import { hours, minutes } from "@jetlag/time";
import type { PauseInterval } from "./time/runclock.ts";
import type { TeamSlot, TeamView } from "./game/game.ts";
import { userText } from "./msg.ts";
import type { AwardLine, HandLine, ScoreBoardTeam } from "./results/results.ts";
import type { ViewerRole } from "./context/game.ts";

const T0 = Temporal.Instant.from("2026-12-23T08:00:00Z");

const SLOT: Readonly<Record<TeamColorSlot, TeamSlot>> = {
  "team.1": "team.1",
  "team.2": "team.2",
  "team.3": "team.3",
  "team.4": "team.4",
  "team.5": "team.5",
  "team.6": "team.6",
};

const hand = (...defIds: string[]): CardInstance[] =>
  defIds.map((defId, i) => ({ id: `h${i + 1}` as CardId, defId }));

const award = (
  n: number,
  source: BonusAward["source"],
  amount: Temporal.Duration,
): BonusAward => ({
  id: `a-${n}` as AwardId,
  source,
  amount,
  status: "awarded",
  awardedAt: T0,
});

/** A run's score with everything the breakdown can show. */
export interface StoryScore {
  readonly score: RunScore;
  readonly hand: readonly HandLine[];
  readonly awards: readonly AwardLine[];
  readonly pauses: readonly PauseInterval[];
}

/**
 * The worked example of 01 §7.1: a medium game, H = 2:10, a Seventh Seal cast
 * at 1:00, a hand of 6, 9, a 10% card and a Duplicate, one Tiny Home and a
 * time trap of 12 minutes. The total is 4:41:30.
 */
export function storyScore(
  over: {
    hiderClock?: Temporal.Duration;
    tinyHomeCasts?: number;
    trap?: boolean;
  } = {},
): StoryScore {
  const awards = [
    award(1, { kind: "seventh_seal" }, hours(1)),
    ...(over.trap === false
      ? []
      : [award(2, { kind: "time_trap" }, minutes(12))]),
  ];
  const score = computeRunScore({
    size: "M",
    hiderClock: over.hiderClock ?? Temporal.Duration.from("PT2H10M"),
    awards,
    hand: hand("tb_4_6_10", "tb_6_9_15", "x_tb_pct_10", "duplicate"),
    assignments: [],
    tinyHomeCasts: over.tinyHomeCasts ?? 1,
    computedAt: T0,
  });
  const percent = resultsMessages.card.percent;
  return {
    score,
    hand: [
      {
        id: "h1",
        kind: "fixed",
        name: resultsMessages.card.timeBonus,
        value: minutes(6),
      },
      {
        id: "h2",
        kind: "fixed",
        name: resultsMessages.card.timeBonus,
        value: minutes(9),
      },
      {
        id: "h3",
        kind: "percent",
        name: percent,
        value: score.handPct,
        percent: 10,
      },
      {
        id: "h4",
        kind: "duplicate",
        name: resultsMessages.card.duplicate,
        value: score.duplicate,
        copies: percent,
      },
    ],
    awards: awards.map(({ id, source, amount, status }) => ({
      id,
      source,
      amount,
      status,
    })),
    pauses: [
      {
        start: T0.add({ minutes: 40 }),
        end: T0.add({ minutes: 52 }),
        reason: "move",
      },
      {
        start: T0.add({ minutes: 95 }),
        end: T0.add({ minutes: 100 }),
        reason: "game",
      },
    ],
  };
}

/** The same run after a correction: a clock adjustment added 25 minutes and the trap was withdrawn. */
export function storyCorrected(): {
  readonly before: StoryScore;
  readonly after: StoryScore;
} {
  return {
    before: storyScore(),
    after: storyScore({
      hiderClock: Temporal.Duration.from("PT2H35M"),
      trap: false,
    }),
  };
}

/** A run that scored nothing: the hider never reached seeking (E-37). */
export function storyZeroScore(): StoryScore {
  const score = computeRunScore({
    size: "M",
    hiderClock: Temporal.Duration.from("PT0S"),
    awards: [],
    hand: [],
    assignments: [],
    tinyHomeCasts: 0,
    computedAt: T0,
  });
  return { score, hand: [], awards: [], pauses: [] };
}

function teamViews(room: ReturnType<typeof makeRoom>): TeamView[] {
  return room.teams.map((team) => ({
    id: team.id,
    name: userText(team.name),
    slot: SLOT[team.color],
  }));
}

/** A team of the fixture room, for the hiding team of a summary. */
export function storyTeam(index = 0): TeamView {
  return teamViews(
    makeRoom({
      seed: "results-run",
      size: "M",
      teamSizes: [2, 2, 1],
      status: "started",
    }),
  )[index]!;
}

/** The standings of a fixture game, with the teams that are in them. */
export interface StoryStandings {
  readonly standings: Standings;
  readonly teams: readonly ScoreBoardTeam[];
  readonly gameEnded: boolean;
  /** The run that is going, as its team and public score. */
  readonly inProgress: {
    readonly teamId: string;
    readonly soFar: Temporal.Duration;
    readonly handBonus: Temporal.Duration;
  } | undefined;
}

/**
 * `ended`: the fixture game after its last run, so the rules have ranked all
 * teams. `midGame`: one run scored, the next one planning. `tiebreak`: two
 * teams with the same best run, ranked by the second. `shared`: two teams
 * equal on both runs, so the win is shared.
 */
export function storyStandings(
  which: "ended" | "midGame" | "tiebreak" | "shared",
): StoryStandings {
  const game = gameState(which === "midGame" ? "betweenRuns" : "gameEnded");
  const views = teamViews(game.room);
  const played = (id: string) =>
    game.state.runs.filter((r) =>
      r.hiderTeamId === id && r.scoring.score !== null
    ).length;
  const teams = views.map((team): ScoreBoardTeam => {
    const count = which === "tiebreak" || which === "shared"
      ? 2
      : played(team.id);
    return {
      team,
      runsPlayed: count,
      runsRemaining: Math.max(
        0,
        (which === "tiebreak" || which === "shared"
          ? 2
          : game.settings.rotations) - count,
      ),
    };
  });
  if (which === "ended") {
    const [a, b, c] = views.map((v) => v.id as TeamId);
    const run = (h: number, m: number, sec: number) =>
      Temporal.Duration.from({ hours: h, minutes: m, seconds: sec });
    const standings = rankTeams([a!, b!, c!], [
      { teamId: a!, total: run(4, 41, 30) },
      { teamId: b!, total: run(3, 50, 12) },
      { teamId: c!, total: run(2, 10, 45) },
    ]);
    return { standings, teams, gameEnded: true, inProgress: undefined };
  }
  if (which === "tiebreak" || which === "shared") {
    const [a, b, c] = views.map((v) => v.id as TeamId);
    const best = Temporal.Duration.from("PT4H41M30S");
    const second = (m: number) => Temporal.Duration.from({ minutes: m });
    const standings = rankTeams(
      [a!, b!, c!],
      [
        { teamId: a!, total: best },
        { teamId: a!, total: second(120) },
        { teamId: b!, total: best },
        { teamId: b!, total: second(which === "shared" ? 120 : 95) },
        { teamId: c!, total: Temporal.Duration.from("PT3H02M10S") },
        { teamId: c!, total: second(40) },
      ],
    );
    return { standings, teams, gameEnded: true, inProgress: undefined };
  }
  const current = game.state.runs.at(-1);
  return {
    standings: standingsOf(game.state),
    teams,
    gameEnded: false,
    inProgress: current === undefined ? undefined : {
      teamId: String(current.hiderTeamId),
      soFar: Temporal.Duration.from("PT1H12M"),
      handBonus: minutes(18),
    },
  };
}

const resume: GameStep = (d) => {
  d.submit("ForceResume", { confirmed: true }, d.host);
};

/**
 * One run, played through the real machine with a pause in it. `events` is
 * the stream as the rules project it for `viewer`: the hider's side gets its
 * own events in full, everyone else gets the redacted form, and the reveal
 * opens the rest. Before the reveal the stream ends where the reveal begins.
 */
export function storyRunEvents(
  viewer: ViewerRole,
  revealed: boolean,
): {
  readonly events: readonly ProjectedEvent[];
  readonly startedAt: Temporal.Instant;
} {
  const game = makeGame({
    name: "results-run",
    room: makeRoom({
      seed: "results-run",
      size: "M",
      teamSizes: [2, 2, 1],
      status: "started",
    }),
    script: [
      startGame,
      startHiding,
      declareStation(),
      roam(minutes(10)),
      endHidingPeriod,
      roam(minutes(8)),
      pauseGame("technical"),
      roam(minutes(6)),
      resume,
      roam(minutes(10)),
      detectEndGame,
      roam(minutes(2)),
      claimFound,
      confirmFound,
      scoreRun,
    ],
  });
  const reveal = game.events.find((e) => e.type === "RunRevealed");
  const run = game.state.runs[0]!;
  const state: RevealState = revealed
    ? { ...NO_REVEALS, revealedRuns: new Set<Id<"Run">>([run.id as RunId]) }
    : NO_REVEALS;
  const audience: Viewer = viewer === "hider"
    ? { class: "hider_team" }
    : viewer === "seeker"
    ? { class: "seeker_side" }
    : { class: "spectator" };
  const seen = game.events.filter((e) =>
    revealed || reveal === undefined || e.seq < reveal.seq
  );
  const events = seen.flatMap((event) => {
    const projected = gameVisibility.project(event, audience, state);
    return projected === null ? [] : [projected];
  });
  return { events, startedAt: events[0]?.at ?? game.now };
}

/**
 * One event of every kind the timeline shows, in the public form. The fixture
 * games do not reach questions, curses or Move windows yet.
 */
// TODO(RULES-06, RULES-09): build these from the question and curse fixture states.
export function storyKindEvents(): {
  readonly events: readonly ProjectedEvent[];
  readonly startedAt: Temporal.Instant;
} {
  const gameId = gameState("started").gameId;
  let seq = 0;
  const at = (minute: number) => T0.add({ minutes: minute });
  const make = (
    type: string,
    minute: number,
    payload: unknown = {},
  ): ProjectedEvent => ({
    seq: ++seq,
    gameId,
    type,
    at: at(minute),
    actor: "system",
    view: "full",
    payload,
  });
  return {
    startedAt: T0,
    events: [
      make("HidingPeriodStarted", 0),
      make("HidingPeriodEnded", 30),
      make("QuestionAsked", 34, { category: "radar" }),
      make("QuestionAnswered", 36),
      make("QuestionAsked", 41, { category: "thermometer" }),
      make("QuestionVetoed", 44),
      make("QuestionAsked", 52, { category: "photo" }),
      make("QuestionRandomized", 55),
      make("CurseCast", 58),
      make("MoveStarted", 61),
      make("MoveEnded", 71),
      make("GamePaused", 75),
      make("GameResumed", 82),
      make("TimeTrapTriggered", 90),
      make("CurseEnded", 96),
      make("EndGameAnnounced", 104),
      make("HiderFoundClaimed", 113),
      make("HiderFoundConfirmed", 114),
      make("RunScored", 115, { version: 1 }),
      make("RunRevealed", 115),
      make("RunScored", 190, { version: 2 }),
      make("GamePaused", 200),
    ],
  };
}
