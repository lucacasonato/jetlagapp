// Makes a game controller reactive and shares it with the screens of the game
// shell. The snapshot is replaced as a whole on every change. Screens read
// `snapshot` and call the controller's actions; views get neither.
//
// The snapshot is read straight from the controller and only the "it changed"
// signal is reactive. A store that set its value when first read would change
// state while a template or a derived value is being computed, which Svelte
// refuses (`state_unsafe_mutation`), and the shell would fail to render.
import { getContext, setContext } from "svelte";
import { createSubscriber } from "svelte/reactivity";
import type { GameController, GameSnapshot } from "./controllers/game.ts";

export class GameRuntime {
  readonly controller: GameController;
  readonly #follow: () => void;

  constructor(controller: GameController) {
    this.controller = controller;
    this.#follow = createSubscriber((update) => controller.onChange(update));
  }

  /** The game as it is now. Reading it in a template or an effect follows it. */
  get snapshot(): GameSnapshot {
    this.#follow();
    return this.controller.snapshot();
  }

  dispose(): void {
    this.controller.stop();
  }
}

const KEY = Symbol("jetlag.game");

export function setGameRuntime(value: GameRuntime): void {
  setContext(KEY, value);
}

export function getGameRuntime(): GameRuntime {
  const value = getContext<GameRuntime | undefined>(KEY);
  if (value === undefined) throw new Error("No game runtime.");
  return value;
}
