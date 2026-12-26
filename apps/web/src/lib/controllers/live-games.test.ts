import { expect, test } from "vitest";
import type { GameController, GameSnapshot } from "./game.ts";
import { liveFactsOf, LiveGames } from "./live-games.ts";

const ready = {
  kind: "ready",
  model: {
    role: "seeker",
    banner: "seeking",
    run: {
      index: 1,
      count: 4,
      clock: {
        state: "running",
        elapsed: Temporal.Duration.from({ minutes: 42 }),
        runningSince: Temporal.Instant.from("2026-12-21T10:00:00Z"),
      },
    },
  },
  facts: { settings: { announceEndGameToSeekers: true } },
} as unknown as GameSnapshot;

test("a game that has not loaded has no facts", () => {
  expect(liveFactsOf({ kind: "loading" })).toBeUndefined();
  expect(liveFactsOf({ kind: "failed", reason: "network" })).toBeUndefined();
});

test("a loaded game gives the role, the phase and the running time", () => {
  const facts = liveFactsOf(ready)!;
  expect(facts.role).toBe("seeker");
  expect(facts.phase).toBe("seeking");
  expect(facts.hiding).toBeUndefined();
  expect(facts.clock?.state).toBe("running");
});

function hidingGame(role: string, clockState: string): GameSnapshot {
  return {
    kind: "ready",
    model: {
      role,
      banner: "hidingPeriod",
      run: {
        hiding: { deadline: Temporal.Instant.from("2026-12-21T10:40:00Z") },
        clock: {
          state: clockState,
          elapsed: Temporal.Duration.from({ seconds: 0 }),
        },
      },
    },
    facts: { settings: { announceEndGameToSeekers: false } },
  } as unknown as GameSnapshot;
}

test("in the hiding period the card counts down and shows no running time", () => {
  const facts = liveFactsOf(hidingGame("hider", "notStarted"))!;
  expect(facts.phase).toBe("hidingPeriod");
  expect(facts.hiding?.deadline.toString()).toBe("2026-12-21T10:40:00Z");
  expect(facts.clock).toBeUndefined();
});

test("in a Move window the card shows the window's time, not the running time", () => {
  const game = (role: string): GameSnapshot =>
    ({
      kind: "ready",
      model: {
        role,
        banner: "move",
        run: {
          move: {
            timer: { deadline: Temporal.Instant.from("2026-12-21T10:20:00Z") },
          },
          clock: {
            state: "paused",
            elapsed: Temporal.Duration.from({ minutes: 42 }),
          },
        },
      },
      facts: { settings: { announceEndGameToSeekers: false } },
    }) as unknown as GameSnapshot;
  for (const role of ["hider", "seeker"]) {
    const facts = liveFactsOf(game(role))!;
    expect(facts.phase).toBe("move");
    expect(facts.move?.deadline.toString()).toBe("2026-12-21T10:20:00Z");
    expect(facts.hiding).toBeUndefined();
    expect(facts.clock).toBeUndefined();
  }
});

test("a seeker is not told about the end game unless the room announces it", () => {
  const game = (announce: boolean) =>
    ({
      kind: "ready",
      model: { role: "seeker", banner: "endGame", run: undefined },
      facts: { settings: { announceEndGameToSeekers: announce } },
    }) as unknown as GameSnapshot;
  expect(liveFactsOf(game(false))?.phase).toBe("seeking");
  expect(liveFactsOf(game(true))?.phase).toBe("endGame");
});

test("between runs the card counts down to the next run", () => {
  const facts = liveFactsOf({
    kind: "ready",
    model: {
      role: "hider",
      banner: "betweenRuns",
      run: {
        clock: {
          state: "notStarted",
          elapsed: Temporal.Duration.from({ seconds: 0 }),
        },
      },
    },
    nextRun: {
      timer: { deadline: Temporal.Instant.from("2026-12-21T10:10:00Z") },
    },
    facts: { settings: { announceEndGameToSeekers: false } },
  } as unknown as GameSnapshot)!;
  expect(facts.phase).toBe("betweenRuns");
  expect(facts.next?.deadline.toString()).toBe("2026-12-21T10:10:00Z");
  expect(facts.hiding).toBeUndefined();
  expect(facts.clock).toBeUndefined();
});

class Fake {
  snap: GameSnapshot = { kind: "loading" };
  started = 0;
  stopped = 0;
  #listener: (() => void) | undefined;
  snapshot() {
    return this.snap;
  }
  onChange(listener: () => void) {
    this.#listener = listener;
    return () => (this.#listener = undefined);
  }
  start() {
    this.started += 1;
    return Promise.resolve();
  }
  stop() {
    this.stopped += 1;
  }
  emit(snap: GameSnapshot) {
    this.snap = snap;
    this.#listener?.();
  }
}

test("live games are followed once, announced, and let go of", () => {
  const made = new Map<string, Fake>();
  const live = new LiveGames((id) => {
    const fake = new Fake();
    made.set(id, fake);
    return fake as unknown as GameController;
  });
  let heard = 0;
  live.onChange(() => (heard += 1));

  live.follow(["a", "b"]);
  live.follow(["a", "b"]);
  expect(made.get("a")?.started).toBe(1);
  expect(live.facts("a")).toBeUndefined();

  made.get("a")!.emit(ready);
  expect(live.facts("a")?.role).toBe("seeker");
  expect(heard).toBe(1);

  live.follow(["a"]);
  expect(made.get("b")?.stopped).toBe(1);
  live.dispose();
  expect(made.get("a")?.stopped).toBe(1);
  expect(live.facts("a")).toBeUndefined();
});
