// What the server answered to the annotation records the outbox sent (02
// §7.4). The outbox's sender is built with the store, before any game screen
// exists; the annotation store of a game listens here for its own game's
// answers, so a change that went through shows as the server holds it at once,
// without waiting for the realtime frame.
import type { AnnotationAnswer } from "@jetlag/client";

type Listener = (answer: AnnotationAnswer) => void;

export class AnnotationReceipts {
  readonly #listeners = new Map<string, Set<Listener>>();

  /** The sender's call: a write of `gameId` was answered. */
  emit(gameId: string, answer: AnnotationAnswer): void {
    for (const listener of [...(this.#listeners.get(gameId) ?? [])]) {
      listener(answer);
    }
  }

  /** Follows the answers of one game. */
  on(gameId: string, listener: Listener): () => void {
    let set = this.#listeners.get(gameId);
    if (set === undefined) {
      set = new Set();
      this.#listeners.set(gameId, set);
    }
    const mine = set;
    mine.add(listener);
    return () => mine.delete(listener);
  }
}
