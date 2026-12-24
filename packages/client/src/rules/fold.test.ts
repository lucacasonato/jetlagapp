import type { StreamItem } from "@jetlag/api/realtime";
import { allGameStates, type GameFixture, stationPort } from "@jetlag/fixtures";
import {
  createPlayMachine,
  gameVisibility,
  initialGameState,
  initialPlayState,
  type PlayEvent,
  type PlayState,
  type Viewer,
} from "@jetlag/rules";
import { describe, expect, test } from "vitest";
import { decodePlayEvent, PLAY_EVENT_TYPES, playFold } from "./fold.ts";

const machine = createPlayMachine(stationPort());

const VIEWERS: readonly Viewer[] = [
  { class: "hider_team" },
  { class: "seeker_side" },
  { class: "spectator" },
];

/** What a viewer's stream carries: projected events as JSON, the way the wire has them. */
function streamOf(fixture: GameFixture, viewer: Viewer): StreamItem[] {
  const items: StreamItem[] = [];
  for (const event of fixture.events) {
    const projected = gameVisibility.project(event, viewer);
    if (projected === null) continue;
    items.push(
      JSON.parse(JSON.stringify({
        seq: items.length + 1,
        at: projected.at,
        type: projected.type,
        view: projected.view,
        ...(projected.runId === undefined ? {} : { runId: projected.runId }),
        ...(projected.actor === undefined ? {} : { actor: projected.actor }),
        data: projected.payload ?? null,
      })),
    );
  }
  return items;
}

const initialOf = (fixture: GameFixture) => (): PlayState =>
  initialPlayState(initialGameState(fixture.config), fixture.settings);

function foldAll(fixture: GameFixture, items: readonly StreamItem[]) {
  const fold = playFold({
    game: fixture.gameId,
    initial: initialOf(fixture),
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
 * Resume positions are owner-only (RULES-04): no team stream carries them, so
 * a viewer's state has none.
 */
const withoutResumePositions = (state: PlayState): PlayState => ({
  ...state,
  game: {
    ...state.game,
    pauses: state.game.pauses.map((p) => ({ ...p, resumePositions: [] })),
    days: state.game.days.map((d) => ({ ...d, resumePositions: [] })),
  },
});

describe("the client fold", () => {
  const fixtures = allGameStates();

  test("knows exactly the machine's event types", () => {
    expect(PLAY_EVENT_TYPES.has("RunScored")).toBe(true);
    expect(PLAY_EVENT_TYPES.has("ChatMessage")).toBe(false);
    const chat = decodePlayEvent("game_1", {
      seq: 1,
      at: "2026-12-22T18:11:00.000Z",
      type: "ChatMessage",
      view: "full",
      data: {},
    });
    expect(chat).toBeUndefined();
  });

  test("the hider team's stream folds to the server's state", () => {
    for (const fixture of fixtures) {
      const state = foldAll(fixture, streamOf(fixture, VIEWERS[0]!));
      expect(state, fixture.name).toEqual(
        withoutResumePositions(fixture.state),
      );
    }
  });

  test("every viewer's stream folds without error and keeps the game's course", () => {
    for (const fixture of fixtures) {
      for (const viewer of VIEWERS) {
        const state = foldAll(fixture, streamOf(fixture, viewer));
        expect(state.game.status, `${fixture.name} ${viewer.class}`).toBe(
          fixture.state.game.status,
        );
        expect(state.runs.length, `${fixture.name} ${viewer.class}`).toBe(
          fixture.state.runs.length,
        );
      }
    }
  });

  test("a decoded event carries Temporal values", () => {
    const fixture = fixtures.find((f) => f.events.length > 3)!;
    const item = streamOf(fixture, VIEWERS[0]!)[0]!;
    const event = decodePlayEvent(fixture.gameId, item) as PlayEvent;
    expect(event.at).toBeInstanceOf(Temporal.Instant);
    expect(event.type).toBe(item.type);
  });
});
