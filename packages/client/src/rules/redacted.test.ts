import { gameVisibility, type PlayState, refold } from "@jetlag/rules";
import { describe, expect, test } from "vitest";
import { playGame } from "../../../rules/src/sim/play.ts";
import { createWorld } from "../../../rules/src/sim/world.ts";
import { playFold } from "./fold.ts";
import {
  evolveRedacted,
  HIDDEN_CARD_DEF,
  REDACTED_EVENT_TYPES,
} from "./redacted.ts";
import { foldAsSynced, streamOf, undefinedPaths, VIEWERS } from "./testing.ts";

const ids = (cards: readonly { id: string }[]) => cards.map((c) => c.id).sort();

// As in `packages/rules/src/sim`: how many games, and the first seed.
const GAMES = Number(process.env["RULES_SIM_GAMES"] ?? 40);
const FROM = Number(process.env["RULES_SIM_FROM"] ?? 1);

describe("redacted items", () => {
  test("every rule that redacts has a fold for it", () => {
    const redacting = Object.entries(gameVisibility.rules)
      .filter(([, rule]) => (rule as { redact?: unknown }).redact !== undefined)
      .map(([type]) => type)
      .sort();
    expect(redacting.length).toBeGreaterThan(15);
    expect([...REDACTED_EVENT_TYPES].sort()).toEqual(redacting);
  });

  test("the shapes the simulated games do not reach", () => {
    const world = createWorld(1);
    const state = playGame(1).state;
    const run = state.runs[0]!;
    const at = (type: string, payload: object) =>
      ({
        seq: 1,
        gameId: "game-1",
        runId: run.id,
        type,
        at: Temporal.Instant.from("2026-12-23T12:00:00Z"),
        actor: "system",
        payload,
        visibility: "public",
        view: "redacted",
      }) as never;
    const evolve = world.machine.evolve;
    const withDiscards = {
      ...state,
      runs: state.runs.map((r) =>
        r.id === run.id
          ? {
            ...r,
            deck: {
              ...r.deck,
              discardPile: [{ id: "c1", defId: "x" }, { id: "c2", defId: "y" }],
            },
          }
          : r
      ),
    } as PlayState;
    const before = withDiscards.runs[0]!.deck;
    const after = evolveRedacted(
      withDiscards,
      at("DiscardPileReshuffled", {}),
      evolve,
    ).runs[0]!.deck;
    expect(after.drawPile.length).toBe(before.drawPile.length + 2);
    expect(after.discardPile).toEqual([]);
    expect(after.reshuffles).toBe(before.reshuffles + 1);

    // A type nobody wrote a fold for changes nothing.
    expect(evolveRedacted(state, at("SomethingNew", { a: 1 }), evolve))
      .toBe(state);
    // A hider-team correction is a bare notice: no record to make.
    expect(
      evolveRedacted(
        state,
        at("CorrectionProposed", {
          correctionId: "correction-9",
          scope: "hider_team",
          approvalPolicy: "both_sides",
          disputeId: null,
        }),
        evolve,
      ).corrections.corrections,
    ).toEqual(state.corrections.corrections);
    // The card and the fix of a Randomize are not sent.
    const rolled = evolveRedacted(
      state,
      at("RandomizeRollRequested", { questionId: "q1", pool: ["a", "b"] }),
      evolve,
    ).runs[0]!.randomizePending;
    expect(rolled).toMatchObject({
      questionId: "q1",
      stage: "roll",
      pool: ["a", "b"],
      hiderFix: null,
    });
    expect(undefinedPaths(rolled)).toEqual([]);
  });

  test("every viewer's stream of a simulated game folds, whole", () => {
    const seen = new Set<string>();
    let adjusted = 0;
    let refolded = 0;
    for (let seed = FROM; seed < FROM + GAMES; seed++) {
      const world = createWorld(seed);
      const report = playGame(seed);
      // What the server's state is: its log re-folded with the corrections.
      // A correction with targets supersedes events by their position in the
      // game's log. Only the hider team's items carry it (`logSeq`), so only
      // its fold can match the targets. What the others cannot see of such a
      // correction they cannot refold (see `corrections.ts`), so their hand
      // sizes are only compared in games without one.
      const targeted = report.events.some((e) =>
        e.type === "CorrectionApplied" &&
        e.payload.targetSeqs.length > 0
      );
      const full: PlayState = refold(
        world.machine,
        world.initial,
        report.events,
      );
      for (const viewer of VIEWERS) {
        const where = `seed ${seed} ${viewer.class}`;
        const fold = playFold({
          game: "game-1",
          initial: () => world.initial,
          machine: world.machine,
        });
        const state = foldAsSynced(
          fold,
          streamOf(report.events, viewer),
          viewer.class,
          (item) => {
            if (item.view === "redacted") seen.add(item.type);
          },
        );
        // Nothing the viewer was not sent is a hole in the state.
        expect(undefinedPaths(state).slice(0, 3), where).toEqual([]);
        expect(state.game.status, where).toBe(full.game.status);
        expect(state.runs.map((r) => r.phase), where).toEqual(
          full.runs.map((r) => r.phase),
        );
        // The hider team is sent every correction in full, so the replacements
        // of the untargeted ones are folded in as the server does.
        if (viewer.class === "hider_team") {
          if (targeted) refolded++;
          expect(state.corrections, `${where} corrections`).toEqual(
            full.corrections,
          );
          expect(
            state.corrections.clockAdjustments,
            `${where} clock adjustments`,
          ).toEqual(full.corrections.clockAdjustments);
          if (Object.keys(full.corrections.clockAdjustments).length > 0) {
            adjusted++;
          }
        }
        // The hider team reads its own hand and knows its draw pile's size.
        if (viewer.class === "hider_team") {
          for (const [i, run] of state.runs.entries()) {
            const want = full.runs[i]!.deck;
            // Cards picked from the pile by a search come in the order the
            // hider was shown them, not the pile's.
            expect(ids(run.deck.hand), `${where} run ${i} hand`).toEqual(
              ids(want.hand),
            );
            expect(run.deck.drawPile.length, `${where} run ${i} pile`).toBe(
              want.drawPile.length,
            );
            // What it does know of the pile is in the pile.
            const pile = new Set(want.drawPile.map((c) => c.id));
            for (const card of run.deck.drawPile) {
              if (card.defId !== HIDDEN_CARD_DEF) {
                expect(pile.has(card.id), `${where} ${card.id}`).toBe(true);
              }
            }
            // Same cards. The pile's order is not known here.
            expect(ids(run.deck.discardPile), `${where} run ${i} discard`)
              .toEqual(ids(want.discardPile));
            // The score, and what a correction did to the run, are the server's.
            expect(run.scoring, `${where} run ${i} scoring`).toEqual(
              full.runs[i]!.scoring,
            );
            expect(run.phase, `${where} run ${i} phase`).toBe(
              full.runs[i]!.phase,
            );
          }
        }
        // A hand a viewer cannot read is still as big as the hand.
        if (viewer.class !== "hider_team" && !targeted) {
          for (const [i, run] of state.runs.entries()) {
            const hand = run.deck.hand;
            expect(hand.every((c) => c.defId === HIDDEN_CARD_DEF), where).toBe(
              true,
            );
            expect(hand.length, `${where} run ${i} hand`).toBe(
              full.runs[i]!.deck.hand.length,
            );
          }
        }
      }
    }
    expect(adjusted, "games with a clock adjustment").toBeGreaterThan(0);
    expect(refolded, "games with a targeted correction").toBeGreaterThan(0);
    // The games play the deck, the questions, corrections and scoring.
    for (
      const type of [
        "DeckShuffled",
        "CardsDrawnDirect",
        "DrawOfferResolved",
        "CardsDiscarded",
        "RunScored",
        "ZoneChanged",
        "CorrectionApplied",
      ]
    ) {
      expect(seen.has(type), type).toBe(true);
    }
  }, 120_000);
});
