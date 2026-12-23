// Test helpers for the game actor. `quizMachine` is a tiny machine with one
// player-obligation deadline (`answer`, extended after an outage) and one
// physical-world deadline (`door`, never extended), the two sides of 05 §2.3.
import {
  accept,
  type ClockTick,
  createVisibility,
  type Deadline,
  type DecideContext,
  type Decision,
  defineVisibility,
  type DomainEvent,
  type EventDraft,
  type Intent,
  type Machine,
  reject,
} from "@jetlag/rules";
import type { DatabaseSync } from "node:sqlite";
import { openStorage, type Storage } from "../db/mod.ts";
import { seedGame } from "../db/testing.ts";
import type { GameDefinition } from "./definition.ts";
import type { OutageWindow } from "./heartbeat.ts";

export interface QuizState {
  answerBy: Temporal.Instant | null;
  doorBy: Temporal.Instant | null;
  log: readonly string[];
}

export type QuizIntent =
  | Intent<"Ask", { answerBy: Temporal.Instant; doorBy: Temporal.Instant }>
  | Intent<"OutageGrace", { from: Temporal.Instant; to: Temporal.Instant }>;

export type QuizEvent =
  | DomainEvent<
    "Asked",
    { answerBy: Temporal.Instant; doorBy: Temporal.Instant }
  >
  | DomainEvent<"AnswerExpired", Record<string, never>>
  | DomainEvent<"DoorExpired", Record<string, never>>
  | DomainEvent<"OutageGranted", {
    from: Temporal.Instant;
    to: Temporal.Instant;
    extendBy: Temporal.Duration;
  }>;

const PUBLIC = { visibility: "public", reveals: [] } as const;
export const quizVisibility = createVisibility<QuizEvent>(
  defineVisibility<QuizEvent>({
    Asked: PUBLIC,
    AnswerExpired: PUBLIC,
    DoorExpired: PUBLIC,
    OutageGranted: PUBLIC,
  }),
);

const cmp = Temporal.Instant.compare;

function draft<T extends QuizEvent["type"]>(
  type: T,
  payload: Extract<QuizEvent, { type: T }>["payload"],
): EventDraft<QuizEvent> {
  return {
    type,
    payload,
    visibility: "public",
  } as EventDraft<QuizEvent>;
}

export const quizMachine: Machine<QuizState, QuizIntent, QuizEvent> = {
  decide(
    state: QuizState,
    intent: QuizIntent | ClockTick,
    _ctx: DecideContext,
  ): Decision<QuizEvent> {
    switch (intent.type) {
      case "Ask":
        return state.answerBy !== null
          ? reject("error.already_asked")
          : accept<QuizEvent>(draft("Asked", intent.payload));
      case "OutageGrace": {
        const { from, to } = intent.payload;
        return accept<QuizEvent>(draft("OutageGranted", {
          from,
          to,
          extendBy: from.until(to),
        }));
      }
      case "ClockTick": {
        const events: EventDraft<QuizEvent>[] = [];
        if (state.answerBy !== null && cmp(state.answerBy, intent.at) <= 0) {
          events.push(draft("AnswerExpired", {}));
        }
        if (state.doorBy !== null && cmp(state.doorBy, intent.at) <= 0) {
          events.push(draft("DoorExpired", {}));
        }
        return accept<QuizEvent>(...events);
      }
    }
  },
  evolve(state, event) {
    switch (event.type) {
      case "Asked":
        return { ...state, ...event.payload, log: [...state.log, "asked"] };
      case "AnswerExpired":
        return {
          ...state,
          answerBy: null,
          log: [...state.log, `answer@${event.at.toString()}`],
        };
      case "DoorExpired":
        return {
          ...state,
          doorBy: null,
          log: [...state.log, `door@${event.at.toString()}`],
        };
      case "OutageGranted": {
        const { from, to, extendBy } = event.payload;
        // A deadline inside the window moves by the window length.
        const answerBy = state.answerBy !== null &&
            cmp(state.answerBy, from) >= 0 && cmp(state.answerBy, to) <= 0
          ? state.answerBy.add(extendBy)
          : state.answerBy;
        return { ...state, answerBy, log: [...state.log, "grace"] };
      }
    }
  },
  nextDeadlines(state): readonly Deadline[] {
    const out: Deadline[] = [];
    if (state.answerBy !== null) {
      out.push({ at: state.answerBy, kind: "answer" });
    }
    if (state.doorBy !== null) out.push({ at: state.doorBy, kind: "door" });
    return out;
  },
};

export const quizDefinition: GameDefinition<QuizState, QuizIntent, QuizEvent> =
  {
    machine: quizMachine,
    stateSchemaVersion: 1,
    eventSchemaVersion: 1,
    initialState: () => ({ answerBy: null, doorBy: null, log: [] }),
    visibility: quizVisibility,
    viewers: () => [
      { class: "hider_team" },
      { class: "seeker_side" },
      { class: "spectator" },
    ],
    outageGraceIntent: (window: OutageWindow) => ({
      type: "OutageGrace",
      payload: { from: window.from, to: window.to },
      intentId: `outage-grace:${window.to.toString()}`,
    }),
  };

/** Opens storage in `dir` (or memory) with the given game rows. */
export function openTestStorage(dir: string, gameIds: string[]): Storage {
  const storage = openStorage(dir);
  for (const id of gameIds) {
    const exists = storage.main.prepare("SELECT 1 FROM games WHERE id = ?")
      .get(id);
    if (exists === undefined) seedGame(storage.main, id);
  }
  return storage;
}

export function gameEventTypes(db: DatabaseSync, gameId: string): string[] {
  return (db.prepare(
    "SELECT type FROM game_events WHERE game_id = ? ORDER BY seq",
  ).all(gameId) as { type: string }[]).map((r) => r.type);
}
