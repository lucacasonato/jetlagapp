// What the Map tab's status chip shows (03 §2.9.1): the one thing about the
// run that must be glanceable over the full-screen map. The run's panel and
// actions are in the Game tab; the chip opens it.
import type { GameReady } from "./game.ts";
import type { GameTimer, RunClockView } from "./game-model.ts";

export type MapStatus =
  /** The hider is outside their hiding zone, this far. */
  | { readonly kind: "outside"; readonly metres: number }
  /** A Move window is open. */
  | { readonly kind: "move"; readonly timer: GameTimer }
  /** The hiding period runs. */
  | { readonly kind: "hiding"; readonly timer: GameTimer }
  /** The end game has begun, or "found" waits for the other side. */
  | { readonly kind: "ending" }
  /** Seeking: the run's clock. */
  | { readonly kind: "clock"; readonly clock: RunClockView }
  /** Before the hiding period: the hider starts it in the Game tab. */
  | { readonly kind: "planning"; readonly hider: boolean };

/** The chip for this game, or `undefined` when there is no run to show. */
export function mapStatusOf(
  game: Pick<GameReady, "model" | "end">,
  outsideZoneM: number | undefined,
): MapStatus | undefined {
  const run = game.model.run;
  if (run === undefined || game.model.status === "completed") return undefined;
  if (outsideZoneM !== undefined) {
    return { kind: "outside", metres: outsideZoneM };
  }
  if (run.move !== undefined) return { kind: "move", timer: run.move.timer };
  if (run.phase === "planning") {
    return { kind: "planning", hider: game.model.role === "hider" };
  }
  if (run.phase === "hiding_period") {
    return run.hiding === undefined
      ? undefined
      : { kind: "hiding", timer: run.hiding };
  }
  const end = game.end;
  if (
    end !== undefined &&
    (end.endGameStarted || end.claim !== undefined || end.settling)
  ) {
    return { kind: "ending" };
  }
  return { kind: "clock", clock: run.clock };
}
