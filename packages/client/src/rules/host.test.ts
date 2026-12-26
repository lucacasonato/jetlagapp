import { gameState, stationPort } from "@jetlag/fixtures";
import { fsReader } from "@jetlag/fixtures/node";
import { questionsForSize } from "@jetlag/rules";
import { beforeAll, describe, expect, test } from "vitest";
import { monacoPackSource, now } from "../geo/cases.ts";
import { loadMapPack, type MapPack } from "../geo/pack.ts";
import { type CardId, type PlayState, step } from "@jetlag/rules";
import { HIDDEN_CARD_DEF } from "./redacted.ts";
import { createRulesHost, HIDDEN_CARDS_REJECTION } from "./host.ts";

let pack: MapPack;
beforeAll(async () => {
  pack = await loadMapPack(await monacoPackSource(fsReader("monaco")));
});

function host() {
  return createRulesHost({
    stations: stationPort(),
    questions: {
      geo: pack.geoPort({
        seekers: () => [],
        now,
        hiderStation: () => null,
      }),
    },
  });
}

describe("the rules host", () => {
  test("previews an intent without changing the state", () => {
    const fixture = gameState("seeking");
    const before = JSON.stringify(fixture.state);
    const hider = fixture.state.game.config.roster.members.find((m) =>
      m.teamId === fixture.state.runs.at(-1)!.hiderTeamId
    )!;
    const result = host().preview(
      fixture.state,
      {
        type: "DeclareEndGame",
        payload: { hidingSpot: { lat: 47.3779, lon: 8.5403 } },
        intentId: "preview-1",
      },
      {
        game: fixture.gameId,
        now: fixture.now,
        actor: hider.id as never,
      },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.events.map((e) => e.type)).toContain("EndGameStarted");
    expect(result.state).not.toEqual(fixture.state);
    expect(JSON.stringify(fixture.state)).toBe(before);
  });

  test("a refused preview says why", () => {
    const fixture = gameState("lobby");
    const result = host().preview(
      fixture.state,
      {
        type: "DeclareEndGame",
        payload: { hidingSpot: { lat: 47.3779, lon: 8.5403 } },
        intentId: "preview-2",
      },
      { game: fixture.gameId, now: fixture.now, actor: "system" },
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toMatch(/^error\./);
  });

  test("the composer lists the room's questions and what stops each", () => {
    const fixture = gameState("seeking");
    const entries = host().composer(fixture.state, fixture.now);
    expect(entries.length).toBe(
      questionsForSize(fixture.state.settings.size).length,
    );
    const radar = entries.find((e) => e.def.id === "radar.r1")!;
    expect(radar.disabled).toBeNull();
    // Before seeking nothing can be asked.
    const hiding = gameState("hidingPeriod");
    const blocked = host().composer(hiding.state, hiding.now);
    expect(blocked.every((e) => e.disabled !== null)).toBe(true);
  });

  test("the fold folds the fixture's stream", () => {
    const fixture = gameState("seeking");
    const fold = host().fold({
      game: fixture.gameId,
      initial: () => fixture.state,
    });
    expect(fold.initial()).toBe(fixture.state);
  });

  describe("with cards the viewer cannot see", () => {
    const hiddenCards = (n: number) =>
      Array.from({ length: n }, (_, i) => ({
        id: `hidden:draw:${i + 1}` as CardId,
        defId: HIDDEN_CARD_DEF,
      }));
    /** The fixture's live run with a hidden draw pile and the given overrides. */
    function withDeck(phase: "seeking" | "settlement", deck: object) {
      const fixture = gameState("seeking");
      const run = fixture.state.runs.at(-1)!;
      const state = {
        ...fixture.state,
        runs: [
          ...fixture.state.runs.slice(0, -1),
          {
            ...run,
            phase,
            deck: { ...run.deck, drawPile: hiddenCards(6), ...deck },
          },
        ],
      } as PlayState;
      return { state, runId: run.id, now: fixture.now, game: fixture.gameId };
    }

    test("a score preview that would read a hidden hand is refused, not thrown", () => {
      const f = withDeck("settlement", {
        hand: [{ id: "hidden:hand:1" as CardId, defId: HIDDEN_CARD_DEF }],
        offer: null,
      });
      const result = host().preview(
        f.state,
        { type: "ScoreRun", payload: {}, intentId: "preview-score" },
        { game: f.game, now: f.now, actor: "system" },
      );
      expect(result).toEqual({ ok: false, error: HIDDEN_CARDS_REJECTION });
      // The rules themselves throw on it, which is what the host catches.
      expect(() =>
        step(
          host().machine,
          f.state,
          { type: "ScoreRun", payload: {}, intentId: "preview-score" },
          { now: f.now, actor: "system" },
          { gameId: f.game as never, nextSeq: 1 },
        )
      ).toThrow(RangeError);
    });

    test("the same preview with a readable hand still scores", () => {
      const f = withDeck("settlement", {
        hand: [{ id: "c1" as CardId, defId: "veto" }],
        offer: null,
        drawPile: [],
      });
      const result = host().preview(
        f.state,
        { type: "ScoreRun", payload: {}, intentId: "preview-score" },
        { game: f.game, now: f.now, actor: "system" },
      );
      expect(result.ok).toBe(true);
    });
  });
});
