// Simulated games (RULES-14). Each seed is one random game played to its end
// with invariants checked after every step.
//
//   RULES_SIM_GAMES=1000 pnpm exec vitest run packages/rules/src/sim
//
// plays 1,000 games (about 35 s). The default of 150 keeps `pnpm check` fast
// (about 5 s). `RULES_SIM_FROM` moves the first seed.
//
// A quarter of the games play the base deck, the rest the expansion deck
// (RULES-15): the full one, or a focus deck with nine expansion curses so
// that all fifty come up over many games. With 600 games or more, every
// expansion curse must have been cast.
import { describe, expect, test } from "vitest";
import { EXPANSION_CARDS } from "../catalog/expansion-cards.ts";
import { gameVisibility } from "../events.ts";
import { Checker } from "./invariants.ts";
import { playGame } from "./play.ts";
import { createWorld, deckKindOf } from "./world.ts";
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
  // Expansion deck.
  "PlaceTimeTrap",
  "TriggerTimeTrap",
  "PredictQuestion",
  "SearchPick",
] as const;

/** Intents that only a long run of the expansion deck is sure to reach. */
const MUST_HAPPEN_LONG = [
  "ReorderTop",
  "GuessLongShotStation",
  "SubmitSniperPhoto",
  "ConfirmSniperPhoto",
  "RejectSniperPhoto",
  "PlayDuplicateCurse",
] as const;

const EXPANSION_CURSES = EXPANSION_CARDS.filter((c) => c.kind === "curse")
  .map((c) => c.id);
/** Casts needed in the default run: most of the expansion curses. */
const MIN_CURSES_DEFAULT = 30;

describe(`simulated games (${GAMES} from seed ${FROM})`, () => {
  test("every game plays to its end without breaking an invariant", () => {
    const accepted: Record<string, number> = {};
    const casts: Record<string, number> = {};
    const failures: string[] = [];
    for (let seed = FROM; seed < FROM + GAMES; seed++) {
      const r = playGame(seed);
      for (const [k, v] of Object.entries(r.accepted)) {
        accepted[k] = (accepted[k] ?? 0) + v;
      }
      for (const [k, v] of Object.entries(r.casts)) {
        casts[k] = (casts[k] ?? 0) + v;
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
    const cast = EXPANSION_CURSES.filter((id) => (casts[id] ?? 0) > 0);
    if (GAMES >= 600) {
      const missing = EXPANSION_CURSES.filter((id) => !cast.includes(id));
      expect(missing, "expansion curses never cast").toEqual([]);
      for (const name of MUST_HAPPEN_LONG) {
        expect(accepted[name] ?? 0, `${name} was never accepted`)
          .toBeGreaterThan(0);
      }
    } else if (GAMES >= 150) {
      expect(cast.length).toBeGreaterThanOrEqual(MIN_CURSES_DEFAULT);
    }
  }, 600_000);

  test("the seeds play the base deck, the full deck and focus decks", () => {
    const kinds = new Set<string>();
    for (let seed = FROM; seed < FROM + 24; seed++) {
      const w = createWorld(seed);
      kinds.add(w.deckKind);
      expect(w.deckKind).toBe(deckKindOf(seed));
      const defs = w.deck.entries.filter((e) => e.count > 0).map((e) =>
        e.defId
      );
      expect(defs.includes("x_time_trap")).toBe(w.deckKind !== "base");
      if (w.deckKind === "focus") {
        const curses = defs.filter((d) => EXPANSION_CURSES.includes(d));
        expect(curses.length).toBeGreaterThanOrEqual(5);
        expect(curses.length).toBeLessThanOrEqual(9);
      }
    }
    expect([...kinds].sort()).toEqual(["base", "focus", "full"]);
  });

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

  /** An event of the expansion cards, stamped as the rules stamp it. */
  const event = (
    base: ReturnType<typeof started>,
    n: number,
    type: string,
    payload: Record<string, unknown>,
  ) => {
    const first = base.events[0]!;
    return {
      ...first,
      seq: base.events.length + n,
      runId: "run-1" as never,
      type,
      payload,
      visibility: gameVisibility.visibilityOf(type as never, payload as never),
    } as never;
  };

  test("catches a Trickster lie that shows in the seekers' view", () => {
    const s = started();
    s.checker.afterStep(s.events);
    s.checker.afterStep([
      event(s, 1, "QuestionAnswered", {
        questionId: "q1",
        answer: { kind: "yes" },
        publicProvenance: "trickster_override",
        late: false,
        receivedAt: s.events[0]!.at,
        overdueSince: null,
      }),
    ]);
    expect(s.checker.violations.join()).toContain("trickster_override");
  });

  test("catches a secret question in a public event", () => {
    const s = started();
    s.checker.afterStep(s.events);
    s.checker.afterStep([
      event(s, 1, "SoothsayerPredicted", {
        curseId: "run-1-curse-1",
        catalogId: "radar.r4",
      }),
      event(s, 2, "QuestionClosed", { questionId: "q1", note: "radar.r4" }),
    ]);
    expect(s.checker.violations.join()).toContain("secret radar.r4");
  });

  test("catches a draw after Empty Mind stopped them", () => {
    const s = started();
    s.checker.afterStep(s.events);
    s.checker.afterStep([
      event(s, 1, "RewardModifierChanged", { modifier: "no_more_draws" }),
      event(s, 2, "CardsDrawnDirect", {
        source: { kind: "powerup", cardId: "c1" },
        cards: [],
        castNow: [],
        handSize: 0,
        sequenceIndex: 1,
        sequenceLength: 1,
      }),
    ]);
    expect(s.checker.violations.join()).toContain("after Empty Mind");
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
