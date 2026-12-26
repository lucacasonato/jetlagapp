// The streams of the SRV-13 whole-game test, as the server stored them for each
// viewer class, folded by the client. The fixture is written by
//
//   deno test <the check:test flags> server/src/game/e2e.test.ts -- --record-streams
//
// so what is folded here is what the real projection and the real stream
// store produced, not what these tests think they produce.
import { readFileSync } from "node:fs";
import type { StreamItem } from "@jetlag/api/realtime";
import {
  createPlayMachine,
  type PlayState,
  type RunRecord,
} from "@jetlag/rules";
import { stationPort } from "@jetlag/fixtures";
import { describe, expect, test } from "vitest";
import { playFold } from "./fold.ts";
import { HIDDEN_CARD_DEF } from "./redacted.ts";
import { decode, undefinedPaths } from "./testing.ts";

interface Recorded {
  initial: unknown;
  streams: Record<string, StreamItem[]>;
}

const recorded: Recorded = JSON.parse(
  readFileSync(new URL("./fixtures/e2e-streams.json", import.meta.url), "utf8"),
);

const machine = createPlayMachine(stationPort());

function foldStream(items: readonly StreamItem[]): PlayState {
  const fold = playFold({
    game: "game-1",
    initial: () => decode(recorded.initial) as PlayState,
    machine,
  });
  let state = fold.initial();
  for (const item of items) {
    const event = fold.decode(item, "stream");
    if (event !== undefined) state = fold.evolve(state, event);
  }
  return state;
}

/**
 * What one viewer folds: its game stream and its own `user_private` stream,
 * in the order the local store keeps them (server time, stream, seq). A
 * private stream has no `GameStarted`, so it never folds alone.
 */
function foldViewer(game: string, privateStream: string): PlayState {
  const entries = [game, privateStream].flatMap((stream) =>
    recorded.streams[stream]!.map((item) => ({ stream, item }))
  ).sort((a, b) =>
    (a.item.at < b.item.at ? -1 : a.item.at > b.item.at ? 1 : 0) ||
    (a.stream < b.stream ? -1 : a.stream > b.stream ? 1 : 0) ||
    a.item.seq - b.item.seq
  );
  return foldStream(entries.map((e) => e.item));
}

const GAME_STREAMS = ["hider_team", "seeker_side", "spectator"];
const privateStreams = () =>
  Object.keys(recorded.streams).filter((n) => n.startsWith("user_private:"));

const dataOf = (item: StreamItem) => item.data as Record<string, unknown>;
const of = (stream: string, type: string, view?: StreamItem["view"]) =>
  recorded.streams[stream]!.filter((i) =>
    i.type === type && (view === undefined || i.view === view)
  );

/** The runs of the game, in order. */
const runIds = (state: PlayState): string[] => state.runs.map((r) => r.id);
const deckOf = (run: RunRecord) => run.deck;

describe("the streams of a real game", () => {
  test("the recording has the classes of viewer that the server writes", () => {
    const names = Object.keys(recorded.streams);
    expect(names).toContain("hider_team");
    expect(names).toContain("seeker_side");
    expect(names).toContain("spectator");
    expect(names.some((n) => n.startsWith("user_private:"))).toBe(true);
    // The redactions that used to break the fold are in it.
    for (const stream of ["hider_team", "seeker_side", "spectator"]) {
      expect(of(stream, "DeckShuffled", "redacted").length, stream)
        .toBeGreaterThan(0);
    }
    for (const stream of ["seeker_side", "spectator"]) {
      for (
        const type of ["DrawOfferResolved", "CardsDiscarded", "ZoneChanged"]
      ) {
        expect(of(stream, type, "redacted").length, `${stream} ${type}`)
          .toBeGreaterThan(0);
      }
    }
  });

  test("the hider team's items carry their log positions, redacted and private ones do not", () => {
    for (const i of recorded.streams["hider_team"]!) {
      expect(i.logSeq !== undefined, `${i.type} ${i.view}`)
        .toBe(i.view !== "redacted");
    }
    for (const stream of privateStreams()) {
      for (const i of recorded.streams[stream]!) {
        expect(i.logSeq, stream).toBeUndefined();
      }
    }
  });

  test("every game stream folds, whole, to a finished game with no holes", () => {
    for (const name of GAME_STREAMS) {
      const state = foldStream(recorded.streams[name]!);
      expect(undefinedPaths(state).slice(0, 3), name).toEqual([]);
      expect(state.game.status, name).toBe("completed");
      expect(state.runs.map((r) => r.phase), name).toEqual([
        "scored",
        "scored",
      ]);
    }
  });

  test("a viewer folds its private stream with its game stream", () => {
    expect(privateStreams().length).toBeGreaterThan(0);
    const resumes = (state: PlayState) =>
      state.game.days.flatMap((d) => d.resumePositions).length;
    for (const game of GAME_STREAMS) {
      const alone = foldStream(recorded.streams[game]!);
      for (const stream of privateStreams()) {
        const state = foldViewer(game, stream);
        const name = `${game} + ${stream}`;
        expect(undefinedPaths(state).slice(0, 3), name).toEqual([]);
        expect(state.game.status, name).toBe("completed");
        expect(state.runs.map((r) => r.phase), name).toEqual([
          "scored",
          "scored",
        ]);
        // The pinned position is the private stream's, and it is folded in.
        expect(resumes(state), name).toBe(resumes(alone) + 1);
      }
    }
  });

  test("the seekers and the spectators fold to the same state", () => {
    expect(foldStream(recorded.streams["spectator"]!)).toEqual(
      foldStream(recorded.streams["seeker_side"]!),
    );
  });

  test("a viewer outside the hider team knows the deck's sizes and no card", () => {
    const state = foldStream(recorded.streams["seeker_side"]!);
    expect(runIds(state).length).toBe(2);
    for (const run of state.runs) {
      const deck = deckOf(run);
      const shuffled = of("seeker_side", "DeckShuffled").find((i) =>
        i.runId === run.id
      )!;
      // The pile has the size the shuffle stated, and nothing readable.
      expect(deck.drawPile.length).toBe(dataOf(shuffled)["drawPileSize"]);
      // The hand is as big as the last event that stated its size.
      const stated = recorded.streams["seeker_side"]!.filter((i) =>
        i.runId === run.id && typeof dataOf(i)["handSize"] === "number"
      ).at(-1);
      expect(deck.hand.length).toBe(
        stated === undefined ? 0 : dataOf(stated)["handSize"],
      );
      for (
        const card of [...deck.drawPile, ...deck.hand, ...deck.discardPile]
      ) {
        expect(card.defId).toBe(HIDDEN_CARD_DEF);
      }
    }
  });

  test("the hider team reads its hand, and has every card of the deck", () => {
    const stream = recorded.streams["hider_team"]!;
    const state = foldStream(stream);
    for (const run of state.runs) {
      const deck = deckOf(run);
      const shuffled = stream.find((i) =>
        i.type === "DeckShuffled" && i.runId === run.id
      )!;
      // No card is lost or made up: the piles hold the deck the shuffle
      // stated. The draw pile itself is what the offers and the reshuffles
      // left of it, which the fold has already done.
      const cards = [
        deck.drawPile,
        deck.hand,
        deck.discardPile,
        deck.inPlay,
        deck.removedFromRun,
      ].reduce((n, pile) => n + pile.length, 0);
      expect(cards).toBe(dataOf(shuffled)["drawPileSize"]);
      const stated = stream.filter((i) =>
        i.runId === run.id && typeof dataOf(i)["handSize"] === "number"
      ).at(-1);
      expect(deck.hand.length).toBe(
        stated === undefined ? 0 : dataOf(stated)["handSize"],
      );
      // Everything it holds or has used is a card it was shown.
      for (const card of [...deck.hand, ...deck.discardPile]) {
        expect(card.defId).not.toBe(HIDDEN_CARD_DEF);
      }
    }
  });

  test("an applied correction's replacements are folded in", () => {
    // The game corrects run 1's clock by five minutes. The replacement event
    // is not in any stream: the fold adds it when the correction is applied.
    for (const stream of ["hider_team", "seeker_side", "spectator"]) {
      const state = foldStream(recorded.streams[stream]!);
      expect(
        state.corrections.clockAdjustments["run-1"]?.toString(),
        stream,
      ).toBe("PT5M");
      expect(state.corrections.corrections.map((c) => c.status), stream)
        .toEqual(["applied"]);
    }
  });
});
