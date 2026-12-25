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
import { undefinedPaths } from "./testing.ts";

interface Recorded {
  initial: unknown;
  streams: Record<string, StreamItem[]>;
}

const recorded: Recorded = JSON.parse(
  readFileSync(new URL("./fixtures/e2e-streams.json", import.meta.url), "utf8"),
);

/** The server's JSON codec: Temporal values are one-key objects. */
function decode(json: unknown): unknown {
  if (Array.isArray(json)) return json.map(decode);
  if (json === null || typeof json !== "object") return json;
  const entries = Object.entries(json);
  if (entries.length === 1) {
    const [key, text] = entries[0]!;
    if (typeof text === "string") {
      if (key === "$instant") return Temporal.Instant.from(text);
      if (key === "$zoned") return Temporal.ZonedDateTime.from(text);
      if (key === "$duration") return Temporal.Duration.from(text);
    }
  }
  return Object.fromEntries(entries.map(([k, v]) => [k, decode(v)]));
}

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

  test("every stream folds, whole, to a finished game with no holes", () => {
    for (const [name, items] of Object.entries(recorded.streams)) {
      const state = foldStream(items);
      expect(undefinedPaths(state).slice(0, 3), name).toEqual([]);
      if (name.startsWith("user_private:")) continue;
      expect(state.game.status, name).toBe("completed");
      expect(state.runs.map((r) => r.phase), name).toEqual([
        "scored",
        "scored",
      ]);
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

  test("the hider team reads its hand, and knows its pile's size", () => {
    const stream = recorded.streams["hider_team"]!;
    const state = foldStream(stream);
    for (const run of state.runs) {
      const deck = deckOf(run);
      const shuffled = stream.find((i) =>
        i.type === "DeckShuffled" && i.runId === run.id
      )!;
      const drawn = stream.filter((i) =>
        i.runId === run.id && i.type === "DrawOfferCreated"
      ).reduce((n, i) => n + (dataOf(i)["revealed"] as unknown[]).length, 0);
      expect(deck.drawPile.length).toBe(
        (dataOf(shuffled)["drawPileSize"] as number) - drawn,
      );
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
});
