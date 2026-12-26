// What the Games tab knows about its live games (03 §2.2, H1): the viewer's
// role, the phase and the run clock. The room list has none of it, so each
// live room is followed like the game shell follows it, and the card shows
// what the viewer's own streams carry. Until a game has loaded, its card shows
// the name and the way back in.
import type { LiveFacts } from "../../views/games-home.ts";
import type { GameController, GameSnapshot } from "./game.ts";

/** The facts of a live card from a game that has loaded. */
export function liveFactsOf(snapshot: GameSnapshot): LiveFacts | undefined {
  if (snapshot.kind !== "ready") return undefined;
  const { model, facts } = snapshot;
  const run = model.run;
  // A seeker learns of the end game only when the room announces it.
  const phase = model.banner === "endGame" && model.role === "seeker" &&
      !facts.settings.announceEndGameToSeekers
    ? "seeking"
    : model.banner;
  // The clock of the current phase: the hiding period counts down, seeking
  // shows the hider's running time. Nothing before either has started.
  const hiding = phase === "hidingPeriod" ? run?.hiding : undefined;
  // Between runs the card counts down to the next run, as it does for hiding.
  const next = phase === "betweenRuns" ? snapshot.nextRun?.timer : undefined;
  // A Move window shows its own time: the hider's clock waits during it.
  const move = phase === "move" ? run?.move?.timer : undefined;
  const clock = hiding === undefined && next === undefined &&
      move === undefined &&
      run?.clock.state !== "notStarted"
    ? run?.clock
    : undefined;
  return {
    role: model.role,
    phase,
    hiding: hiding === undefined ? undefined : {
      deadline: hiding.deadline,
      remainingAtPause: hiding.remainingAtPause,
    },
    next: next === undefined ? undefined : {
      deadline: next.deadline,
      remainingAtPause: next.remainingAtPause,
    },
    move: move === undefined ? undefined : {
      deadline: move.deadline,
      remainingAtPause: move.remainingAtPause,
    },
    clock: clock === undefined ? undefined : {
      state: clock.state,
      elapsed: clock.elapsed,
      runningSince: clock.runningSince,
    },
  };
}

type Listener = () => void;

export class LiveGames {
  readonly #make: (id: string) => GameController;
  readonly #games = new Map<string, {
    controller: GameController;
    stop: () => void;
  }>();
  readonly #facts = new Map<string, LiveFacts>();
  readonly #listeners = new Set<Listener>();

  constructor(make: (id: string) => GameController) {
    this.#make = make;
  }

  /** Follows these games and lets go of the others. */
  follow(ids: readonly string[]): void {
    for (const [id, game] of this.#games) {
      if (ids.includes(id)) continue;
      game.stop();
      game.controller.stop();
      this.#games.delete(id);
      this.#facts.delete(id);
    }
    for (const id of ids) {
      if (this.#games.has(id)) continue;
      const controller = this.#make(id);
      const update = () => {
        const facts = liveFactsOf(controller.snapshot());
        if (facts === undefined) this.#facts.delete(id);
        else this.#facts.set(id, facts);
        for (const listener of this.#listeners) listener();
      };
      this.#games.set(id, { controller, stop: controller.onChange(update) });
      void controller.start();
    }
  }

  facts(id: string): LiveFacts | undefined {
    return this.#facts.get(id);
  }

  onChange(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  dispose(): void {
    this.follow([]);
    this.#listeners.clear();
  }
}
