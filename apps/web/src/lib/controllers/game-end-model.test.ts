import {
  emptyCurses,
  emptyDeck,
  emptyScoring,
  type PlayState,
  type RunRecord,
} from "@jetlag/rules";
import { zTimeZone } from "@jetlag/time";
import { expect, test } from "vitest";
import {
  boardOf,
  endViewOf,
  gameOverOf,
  nextRunOf,
  runIdAt,
  summariesOf,
} from "./game-end-model.ts";
import { deriveGame, roleOf } from "./game-model.ts";
import { initialPlayStateOf, type RoomFacts } from "./room-facts.ts";

const facts: RoomFacts = {
  settings: {
    size: "S",
    units: "metric",
    expansion: false,
    timeZone: zTimeZone.parse("Europe/Monaco"),
    rotations: 1,
    announceEndGameToSeekers: false,
    inAppDice: true,
    schedule: { days: [], hardOutAt: null, hardOutRunPolicy: "score_as_found" },
  },
  mapVersionId: "mv_x",
  viewer: "mbr_a",
  teams: [
    { id: "tem_1", name: "Reds", color: "red" },
    { id: "tem_2", name: "Blues", color: "blue" },
  ],
  members: [
    { membershipId: "mbr_a", displayName: "A", teamId: "tem_1", isHost: true },
    { membershipId: "mbr_b", displayName: "B", teamId: "tem_2", isHost: false },
  ],
  hidingOrder: ["tem_2", "tem_1"],
};

const at = (iso: string) => Temporal.Instant.from(iso);
const minutes = (n: number) => Temporal.Duration.from({ minutes: n });

/** A run record with what the end of a run reads; the rest is not used here. */
function run(index: number, over: Partial<RunRecord> = {}): RunRecord {
  return {
    id: runIdAt(index) as RunRecord["id"],
    index,
    rotation: 0,
    hiderTeamId: facts.hidingOrder[index % 2]! as RunRecord["hiderTeamId"],
    phase: "seeking",
    startLocation: null,
    planningStartedAt: at("2026-12-26T10:00:00Z"),
    hidingPeriodStartedAt: at("2026-12-26T10:10:00Z"),
    hidingPeriod: minutes(30),
    seekingStartedAt: at("2026-12-26T10:40:00Z"),
    station: null,
    stationFarFromAnchor: null,
    stationAuditFlagged: null,
    anchor: null,
    zones: [],
    endGame: null,
    hidingSpotCorrection: null,
    claim: null,
    disputes: 0,
    stoppedAt: null,
    endedAt: null,
    endReason: null,
    abortReason: null,
    exclusions: { moveWindows: [], overdueQuestions: [] },
    move: null,
    moveStationDue: false,
    randomizePending: null,
    timeTraps: [],
    deck: emptyDeck(),
    scoring: emptyScoring(),
    questions: [],
    thermometer: null,
    curses: emptyCurses(),
    ...over,
  } as RunRecord;
}

function scored(index: number, total: Temporal.Duration): RunRecord {
  return run(index, {
    phase: "scored",
    endReason: "found",
    scoring: {
      ...emptyScoring(),
      scoreVersion: 1,
      score: {
        hiderClock: total,
        seventhSeal: Temporal.Duration.from({ seconds: 0 }),
        base: total,
        handFixed: Temporal.Duration.from({ seconds: 0 }),
        handPct: Temporal.Duration.from({ seconds: 0 }),
        duplicate: Temporal.Duration.from({ seconds: 0 }),
        duplicateAssignments: [],
        tinyMultiplier: 1,
        handBonus: Temporal.Duration.from({ seconds: 0 }),
        awards: Temporal.Duration.from({ seconds: 0 }),
        total,
        computedAt: at("2026-12-26T11:00:00Z"),
        finalizedAt: null,
      },
    },
  });
}

function withRuns(...runs: RunRecord[]): PlayState {
  const state = initialPlayStateOf(facts);
  return { ...state, game: { ...state.game, status: "in_progress" }, runs };
}

test("the role follows the team that hides in the last run", () => {
  const first = withRuns(run(0));
  // Blues hide run 1. The server's word was "seeker" for Reds from before.
  expect(roleOf(first, { membershipId: "mbr_a", role: "hider" })).toBe(
    "seeker",
  );
  expect(roleOf(first, { membershipId: "mbr_b" })).toBe("hider");
  const second = withRuns(run(1));
  expect(roleOf(second, { membershipId: "mbr_a" })).toBe("hider");
  expect(roleOf(second, { membershipId: "mbr_b" })).toBe("seeker");
  // No run yet: the server's word.
  expect(roleOf(withRuns(), { membershipId: "mbr_a", role: "hider" })).toBe(
    "hider",
  );
});

test("a found claim is the viewer's own or the other side's", () => {
  const claimed = run(0, {
    phase: "found_pending",
    claim: {
      claimantId: "mbr_a" as never,
      claimantSide: "seeker_side",
      at: at("2026-12-26T11:00:00Z"),
      graceExtension: Temporal.Duration.from({ seconds: 0 }),
    },
    stoppedAt: at("2026-12-26T11:00:00Z"),
  });
  const state = withRuns(claimed);
  const now = at("2026-12-26T11:00:30Z");
  const seeker = endViewOf(state, "seeker", now, () => false);
  const hider = endViewOf(state, "hider", now, () => false);
  expect(seeker?.claim?.claimant).toBe("own_side");
  expect(hider?.claim?.claimant).toBe("other_side");
  // The claim stands two minutes after it was made.
  expect(hider?.claim?.timer.deadline.toString()).toBe(
    "2026-12-26T11:02:00Z",
  );
  expect(endViewOf(withRuns(run(0)), "seeker", now, () => false)?.claim)
    .toBeUndefined();
});

test("the end game is told to a seeker only when it was announced", () => {
  const state = withRuns(run(0));
  const now = at("2026-12-26T11:00:00Z");
  expect(endViewOf(state, "seeker", now, () => false)?.endGameStarted)
    .toBe(false);
  expect(endViewOf(state, "seeker", now, () => true)?.endGameStarted).toBe(
    true,
  );
  const started = withRuns(run(0, {
    endGame: {
      startedAt: now,
      source: "hider_declared",
      hidingSpot: null,
    },
  }));
  const view = endViewOf(started, "hider", now, () => false);
  expect(view?.endGameStarted).toBe(true);
  expect(view?.endGameSource).toBe("hider_declared");
});

test("a scored run is told from its events, one this device lacks from the server's list", () => {
  // A new hider was sent the stream from run 2: run 1 is only in the list.
  const state = withRuns(scored(1, minutes(10)));
  const viewRuns = [
    { index: 0, teamId: "tem_2", score: "PT25M" },
    { index: 1, teamId: "tem_1", score: "PT10M" },
  ];
  const list = summariesOf(state, facts, 2, viewRuns);
  expect(list.map((s) => [s.index, s.team, s.total.toString()])).toEqual([
    [1, "Blues", "PT25M"],
    [2, "Reds", "PT10M"],
  ]);
  expect(list[0]!.detail).toBeUndefined();
  expect(list[0]!.id).toBe("run-1");
  expect(list[1]!.detail?.ending).toBe("found");
  // Nothing scored, nothing listed.
  expect(summariesOf(withRuns(run(0)), facts, 2, [])).toEqual([]);
});

test("a seeker's total is what the public part adds up to", () => {
  const full = scored(0, minutes(25));
  const score = { ...full.scoring.score! } as Record<string, unknown>;
  // The redacted copy has no hand terms and no total.
  delete score["total"];
  delete score["handBonus"];
  const state = withRuns({
    ...full,
    scoring: { ...full.scoring, score: score as never },
  });
  expect(summariesOf(state, facts, 2)[0]!.total.toString()).toBe("PT25M");
});

test("the standings rank the teams by their best run and name the winner", () => {
  const state = withRuns(scored(0, minutes(25)), scored(1, minutes(10)));
  state.game = { ...state.game, status: "completed" };
  const list = summariesOf(state, facts, 2);
  const board = boardOf(facts, list);
  expect(board.standings.winners).toEqual(["tem_2"]);
  expect(board.teams.map((t) => [t.runsPlayed, t.runsRemaining])).toEqual([
    [1, 0],
    [1, 0],
  ]);
  const over = gameOverOf(state, facts, board, undefined);
  expect(over?.winners).toEqual(["Blues"]);
  expect(over?.best.toString()).toBe("PT25M");
  // Not over while the game runs, unless the server says so.
  expect(gameOverOf(withRuns(scored(0, minutes(25))), facts, board, undefined))
    .toBeUndefined();
  expect(gameOverOf(withRuns(), facts, board, "completed")?.winners).toEqual([
    "Blues",
  ]);
});

test("equal best runs are a shared win", () => {
  const state = withRuns(scored(0, minutes(20)), scored(1, minutes(20)));
  const board = boardOf(facts, summariesOf(state, facts, 2));
  expect(board.standings.winners).toEqual(["tem_2", "tem_1"]);
  expect(gameOverOf(state, facts, board, "completed")?.winners).toEqual([
    "Blues",
    "Reds",
  ]);
});

test("the planning break names who hides next and counts down ten minutes", () => {
  const planning = run(1, {
    phase: "planning",
    planningStartedAt: at("2026-12-26T12:00:00Z"),
  });
  const state = withRuns(scored(0, minutes(25)), planning);
  const now = at("2026-12-26T12:03:00Z");
  const list = summariesOf(state, facts, 2);
  const next = nextRunOf(state, facts, 2, now, list);
  expect(next?.team).toBe("Reds");
  expect(next?.index).toBe(2);
  expect(next?.timer?.deadline.toString()).toBe("2026-12-26T12:10:00Z");
  expect(next?.order.map((o) => [o.team, o.total?.toString(), o.current]))
    .toEqual([
      ["Blues", "PT25M", false],
      ["Reds", undefined, true],
    ]);
  // No active run: no planning break.
  expect(nextRunOf(withRuns(scored(0, minutes(25))), facts, 2, now, list))
    .toBeUndefined();
});

test("the winner screen reads the same standings as the Game tab", () => {
  // Blues hid run 1 for 20 minutes, Reds run 2 for 10: Blues win.
  const state = withRuns(scored(0, minutes(20)), scored(1, minutes(10)));
  state.game = { ...state.game, status: "completed" };
  const board = boardOf(facts, summariesOf(state, facts, 2));
  const over = gameOverOf(state, facts, board, undefined);
  const top = board.standings.teams.find((t) => t.rank === 1)!;
  const named = facts.teams.find((t) => t.id === top.teamId)!.name;
  expect(over?.winners).toEqual([named]);
  expect(over?.best.toString()).toBe(top.best.toString());
  // The viewer is mbr_a, on Reds: Reds did not win.
  expect(over?.mine).toBe(false);
  expect(over?.runnerUp?.team).toBe("Reds");
  expect(over?.runnerUp?.behind.toString()).toBe("PT10M");
  // From the other side of the table, the same screen says so.
  const blues = { ...facts, viewer: "mbr_b" };
  expect(gameOverOf(state, blues, board, undefined)?.mine).toBe(true);
});

test("the dispute window is open for five minutes after scoring", () => {
  const state = withRuns(scored(0, minutes(20)));
  const open = summariesOf(state, facts, 2, [], at("2026-12-26T11:02:00Z"));
  expect(open[0]!.detail?.disputeUntil?.toString()).toBe(
    "2026-12-26T11:05:00Z",
  );
  const closed = summariesOf(state, facts, 2, [], at("2026-12-26T11:06:00Z"));
  expect(closed[0]!.detail?.disputeUntil).toBeUndefined();
});

test("the planning break of a later run is between runs, not the hiding period", () => {
  const planning = run(1, { phase: "planning" });
  const state = withRuns(scored(0, minutes(25)), planning);
  const model = deriveGame(
    state,
    { membershipId: "mbr_a" },
    at("2026-12-26T12:03:00Z"),
    { gameId: "g", runCount: 2, zoneConfirmed: () => false },
  );
  expect(model.banner).toBe("betweenRuns");
  const first = deriveGame(
    withRuns(run(0, { phase: "planning" })),
    { membershipId: "mbr_a" },
    at("2026-12-26T12:03:00Z"),
    { gameId: "g", runCount: 2, zoneConfirmed: () => false },
  );
  expect(first.banner).toBe("hidingPeriod");
});
