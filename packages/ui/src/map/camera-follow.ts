// When an editor map may move by itself (SCR-04c): to frame what it shows on
// first load, and when the person asks (Fit). Once they have moved the map
// (a drag, a pinch, the zoom buttons) it never moves by itself again: an
// update that makes the same target anew (a build's progress, an autosave)
// must not snap the zoom back.
import type { CameraTarget } from "@jetlag/map";

export class CameraFollow {
  #key: string | undefined;
  #target: CameraTarget | undefined;
  #moved = false;

  /**
   * The camera to hand the map: the same object while the target is the same
   * (by value), and the last one once the person has moved the map.
   */
  target(next: CameraTarget | undefined): CameraTarget | undefined {
    if (this.#moved && this.#target !== undefined) return this.#target;
    const key = JSON.stringify(next);
    if (key !== this.#key) {
      this.#key = key;
      this.#target = next;
    }
    return this.#target;
  }

  /** The person moved the map: from now on it stays where they put it. */
  moved(): void {
    this.#moved = true;
  }

  /** Whether the person has moved the map. */
  get hasMoved(): boolean {
    return this.#moved;
  }

  /** The person asked for the whole area again (Fit): it may follow again. */
  reset(): void {
    this.#moved = false;
    this.#key = undefined;
  }
}
