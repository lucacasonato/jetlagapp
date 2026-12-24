// Simulated games (RULES-14). Each seed is one random game played to its end
// with invariants checked after every step.
//
//   RULES_SIM_GAMES=1000 pnpm exec vitest run packages/rules/src/sim
//
// plays 1,000 games (about 25 s). The default of 150 keeps `pnpm check` fast
// (about 4 s). `RULES_SIM_FROM` moves the first seed.
import { describe, expect, test } from "vitest";
import { Checker } from "./invariants.ts";
import { playGame } from "./play.ts";
import { createWorld } from "./world.ts";
import { intentsOf } from "./coverage.ts";
import { minutes } from "@jetlag/time";

const env = (name: string, fallback: number): number => {
  const raw = (globalThis as {
    process?: { env?: Record<string, string | undefined> };
  }).process?.env?.[name];
  const n = raw === undefined ? NaN : Number(raw);
  return Number.isInteger(n) && n > 0 ? n : fallback;
};

const GAMES = env("RULES_SIM_GAMES", 150);
const FROM = env("RULES_SIM_FROM", 1);

/** Intents that the default 150 games must each have accepted at least once. */
const MUST_HAPPEN = [
  "StartGame",
  "StartHidingPeriod",
  "DeclareStation",
  "SetLocationAnchor",
  "DeclareEndGame",
  "CorrectHidingSpot",
  "DetectEndGame",
  "ClaimFound",
  "ConfirmFound",
  "DisputeFound",
  "AbortRun",
  "OutageGrace",
  "ScoreRun",
  "Pause",
  "ApproveResume",
  "ForceResume",
  "ConfirmBackAtPosition",
  "EndGameDay",
  "ConfirmGameDayStart",
  "HostStartGameDay",
  "LeaveGame",
  "StartThermometer",
  "CancelThermometer",
  "AskQuestion",
  "SendAnswer",
  "RefreshComputation",
  "CheckAssertedAnswer",
  "ResolveDrawOffer",
  "DiscardCards",
  "PlayVeto",
  "PlayRandomize",
  "PlayDrawPowerup:discard1_draw2",
  "PlayDrawPowerup:discard2_draw3",
  "PlayDrawPowerup:draw1_expand1",
  "StartCurseCost",
  "CastCurse",
  "ClaimCurseClear",
  "ConfirmCurseClear",
  "SatisfyCurseConstraint",
  "ProposeCorrection",
  "ApproveCorrection",
  "RejectCorrection",
  "ForceCorrection",
  "OpenDispute",
  "WithdrawDispute",
] as const;

describe(`simulated games (${GAMES} from seed ${FROM})`, () => {
  test("every game plays to its end without breaking an invariant", () => {
    const accepted: Record<string, number> = {};
    const failures: string[] = [];
    for (let seed = FROM; seed < FROM + GAMES; seed++) {
      const r = playGame(seed);
      for (const [k, v] of Object.entries(r.accepted)) {
        accepted[k] = (accepted[k] ?? 0) + v;
      }
      if (r.violations.length > 0) {
        failures.push(`seed ${seed}: ${r.violations.slice(0, 3).join(" | ")}`);
      } else if (!r.ended) {
        failures.push(`seed ${seed}: not over after ${r.steps} steps`);
      }
    }
    expect(failures).toEqual([]);
    for (const name of MUST_HAPPEN) {
      expect(accepted[name] ?? 0, `${name} was never accepted`)
        .toBeGreaterThan(0);
    }
    expect(intentsOf(accepted).length).toBeGreaterThan(40);
  }, 600_000);

  test("the same seed gives the same event log", () => {
    for (const seed of [3, 41, 777, 2024]) {
      const a = playGame(seed);
      const b = playGame(seed);
      expect(JSON.stringify(b.events)).toBe(JSON.stringify(a.events));
      expect(JSON.stringify(b.state)).toBe(JSON.stringify(a.state));
    }
  });

  test("different seeds give different games", () => {
    const a = playGame(5);
    const b = playGame(6);
    expect(JSON.stringify(a.events)).not.toBe(JSON.stringify(b.events));
  });
});

describe("the checker", () => {
  const started = () => {
    const w = createWorld(7, { size: "S" });
    const r = w.sim.submit({
      type: "StartGame",
      intentId: "x",
      payload: {
        hidingOrder: w.teams,
        rngSeedCommitment: "c",
        startLocation: null,
      },
    }, w.host);
    if (!r.ok) throw new Error(r.error.code);
    return { w, checker: new Checker(w), events: r.events };
  };

  test("accepts a fresh game", () => {
    const { checker, events } = started();
    checker.afterStep(events);
    expect(checker.violations).toEqual([]);
  });

  test("catches a duplicated card", () => {
    const { w, checker, events } = started();
    const run = w.sim.state.runs[0]!;
    const card = run.deck.drawPile[0]!;
    w.sim.state = {
      ...w.sim.state,
      runs: [{ ...run, deck: { ...run.deck, hand: [card] } }],
    };
    checker.afterStep(events);
    expect(checker.violations.join()).toContain("duplicated card");
  });

  test("catches an event that goes back in time", () => {
    const { w, checker, events } = started();
    checker.afterStep(events);
    const first = events[0]!;
    checker.afterStep([{
      ...first,
      seq: events.length + 1,
      at: first.at.subtract(minutes(1)),
    }]);
    expect(checker.violations.join()).toContain("back in time");
    void w;
  });
});
