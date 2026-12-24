import { describe, expect, test } from "vitest";
import {
  createPlayMachine,
  initialGameState,
  initialPlayState,
  replay,
} from "@jetlag/rules";
import {
  ALL_GAME_STATES,
  allGameStates,
  type AnyGameStateName,
  gameConfigOf,
  gameState,
  runSettingsOf,
  stationPort,
} from "./index.ts";

function phaseOf(name: AnyGameStateName) {
  const s = gameState(name).state;
  return { run: s.runs.at(-1), game: s.game };
}

describe("game state fixtures", () => {
  test("every state builds through the real machine", () => {
    const all = allGameStates();
    expect(all.map((g) => g.name)).toEqual(Object.keys(ALL_GAME_STATES));
    expect(all.length).toBeGreaterThanOrEqual(20);
  });

  test("replaying the events gives the stored state", () => {
    const machine = createPlayMachine(stationPort());
    for (const g of allGameStates()) {
      const replayed = replay(
        machine,
        initialPlayState(
          initialGameState(gameConfigOf(g.room)),
          runSettingsOf(g.room),
        ),
        g.events,
      );
      expect(replayed, g.name).toEqual(g.state);
      g.events.forEach((e, i) => {
        expect(e.seq, g.name).toBe(i + 1);
        expect(e.gameId, g.name).toBe(g.gameId);
      });
    }
  });

  test("the same name builds the same game", () => {
    for (const name of Object.keys(ALL_GAME_STATES) as AnyGameStateName[]) {
      const a = gameState(name);
      const b = gameState(name);
      expect(a.events, name).toEqual(b.events);
      expect(a.state, name).toEqual(b.state);
    }
  });

  test("game and run states", () => {
    expect(gameState("lobby").events).toHaveLength(0);
    expect(phaseOf("lobby").game.status).toBe("lobby");
    expect(phaseOf("started").run?.phase).toBe("planning");
    expect(phaseOf("hidingPeriod").run).toMatchObject({
      phase: "hiding_period",
      station: "station-central",
    });
    expect(phaseOf("hidingPeriodNoStation").run?.station).toBeNull();
    expect(phaseOf("seeking").run).toMatchObject({
      phase: "seeking",
      endGame: null,
    });
    expect(phaseOf("seeking").run?.zones).toHaveLength(1);
    expect(phaseOf("seekingNoStation").run?.zones).toHaveLength(0);
    expect(phaseOf("endGameComputed").run?.endGame?.source).toBe("computed");
    expect(phaseOf("endGameDeclared").run?.endGame?.source).toBe(
      "hider_declared",
    );
    expect(phaseOf("foundPending").run?.phase).toBe("found_pending");
    expect(phaseOf("foundDisputed").run).toMatchObject({
      phase: "seeking",
      disputes: 1,
    });
    expect(phaseOf("settlement").run?.phase).toBe("settlement");
  });

  test("runs and rotation", () => {
    expect(phaseOf("betweenRuns").game.status).toBe("in_progress");
    expect(gameState("betweenRuns").state.runs.map((r) => r.phase)).toEqual([
      "scored",
      "planning",
    ]);
    expect(
      new Set(gameState("gameEnded").state.runs.map((r) => r.hiderTeamId))
        .size,
    ).toBe(3);
    expect(phaseOf("gameEnded").game).toMatchObject({
      status: "completed",
      endReason: "all_runs_complete",
    });
    expect(phaseOf("abandoned").game.status).toBe("abandoned");
  });

  test("pause, rest and hard-out", () => {
    expect(phaseOf("paused").game.pauses.at(-1)?.resumedAt).toBeNull();
    expect(phaseOf("pausedPartlyApproved").game.pauses.at(-1)?.approvals)
      .toHaveLength(1);
    expect(phaseOf("resumed").game.pauses.at(-1)).toMatchObject({
      closedBy: "forced",
    });
    expect(phaseOf("resting").game.dayStart).toMatchObject({ opened: false });
    expect(phaseOf("restingCheckOpen").game.dayStart).toMatchObject({
      opened: true,
    });
    expect(phaseOf("restingCheckOpen").game.dayStart?.confirmations)
      .toHaveLength(1);
    expect(phaseOf("dayTwo").game.days).toHaveLength(2);
    expect(phaseOf("hardOut").game).toMatchObject({
      status: "completed",
      endReason: "hard_out",
    });
    expect(phaseOf("hardOut").run).toMatchObject({
      phase: "settlement",
      endReason: "hard_out",
    });
    expect(phaseOf("hardOutVoid").run?.phase).toBe("aborted");
  });

  test("question states", () => {
    const pending = phaseOf("questionPending").run!.questions.at(-1)!;
    expect(pending).toMatchObject({ status: "pending", answer: null });
    expect(pending.computation).toMatchObject({ status: "ok" });

    const answered = phaseOf("questionAnswered").run!.questions.at(-1)!;
    expect(answered.outcome).toBe("answered");
    expect(answered.answer).toMatchObject({
      publicProvenance: "computed",
      provenance: "computed",
    });

    const asserted = phaseOf("questionAsserted").run!.questions.at(-1)!;
    expect(asserted.answer).toMatchObject({
      publicProvenance: "asserted_location_unavailable",
    });

    expect(phaseOf("questionOverdue").run!.questions.at(-1)!.status)
      .toBe("overdue");
  });
});
