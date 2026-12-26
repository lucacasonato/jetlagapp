import { gameState } from "@jetlag/fixtures";
import type { CardId, CardInstance, PlayState } from "@jetlag/rules";
import { describe, expect, test } from "vitest";
import { hasHiddenCards, knownCardDef, splitCards } from "./cards.ts";
import { HIDDEN_CARD_DEF } from "./redacted.ts";

const card = (id: string, defId: string): CardInstance => ({
  id: id as CardId,
  defId,
});
const hidden = (id: string) => card(id, HIDDEN_CARD_DEF);

describe("reading cards that may be hidden", () => {
  test("a hidden card has no definition and does not throw", () => {
    expect(knownCardDef(hidden("h1"))).toBeUndefined();
    expect(knownCardDef(card("c1", "veto"))?.id).toBe("veto");
    // A card the catalog lacks is no better known.
    expect(knownCardDef(card("c2", "not_a_card"))).toBeUndefined();
  });

  test("a pile splits into readable cards and a count of backs", () => {
    const split = splitCards([
      card("c1", "veto"),
      hidden("h1"),
      hidden("h2"),
      card("c2", "move"),
    ]);
    expect(split.known.map((k) => k.card.id)).toEqual(["c1", "c2"]);
    expect(split.known.map((k) => k.def.id)).toEqual(["veto", "move"]);
    expect(split.hidden).toBe(2);
    expect(splitCards([])).toEqual({ known: [], hidden: 0 });
  });

  test("a state says whether any pile holds a hidden card", () => {
    const state = gameState("seeking").state;
    expect(hasHiddenCards(state)).toBe(false);
    const piles = [
      "drawPile",
      "hand",
      "discardPile",
      "removedFromRun",
      "castNow",
      "inPlay",
    ] as const;
    for (const pile of piles) {
      const run = state.runs.at(-1)!;
      const next: PlayState = {
        ...state,
        runs: [
          ...state.runs.slice(0, -1),
          { ...run, deck: { ...run.deck, [pile]: [hidden("h1")] } },
        ],
      };
      expect(hasHiddenCards(next), pile).toBe(true);
    }
  });

  test("a hidden card in an open offer counts", () => {
    const state = gameState("seeking").state;
    const run = state.runs.at(-1)!;
    const offer = {
      id: "offer-1",
      source: "question",
      revealed: [hidden("h1")],
      keep: 1,
      sequenceIndex: 0,
      sequenceLength: 1,
      createdAt: Temporal.Instant.from("2026-12-24T11:00:00Z"),
      pickBy: null,
    };
    const next = {
      ...state,
      runs: [
        ...state.runs.slice(0, -1),
        { ...run, deck: { ...run.deck, offer } },
      ],
    } as unknown as PlayState;
    expect(hasHiddenCards(next)).toBe(true);
  });
});
