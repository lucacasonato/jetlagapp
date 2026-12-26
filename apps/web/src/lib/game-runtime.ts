// Makes a game controller reactive and shares it with the screens of the game
// shell. The snapshot is replaced as a whole on every change. Screens read
// `snapshot` and call the controller's actions; views get neither.
import { getContext, setContext } from "svelte";
import { fromStore, readable } from "svelte/store";
import type { GameController, GameSnapshot } from "./controllers/game.ts";

export class GameRuntime {
  readonly controller: GameController;
  readonly #current: { readonly current: GameSnapshot };

  constructor(controller: GameController) {
    this.controller = controller;
    this.#current = fromStore(
      readable(controller.snapshot(), (set) => {
        set(controller.snapshot());
        return controller.onChange(() => set(controller.snapshot()));
      }),
    );
  }

  /** The game as it is now. Reading it in a template or an effect follows it. */
  get snapshot(): GameSnapshot {
    return this.#current.current;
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
