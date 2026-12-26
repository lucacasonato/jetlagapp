// When the app expects a live connection: a game screen is open and following
// a game, and the account's socket is up or on its way back. The socket serves
// the whole account (the store starts it), so the socket alone says nothing.
import type { ConnectionState } from "@jetlag/client";

/** A socket that is open or on its way back (not idle, not ended). */
export function socketExpected(state: ConnectionState): boolean {
  return state.kind !== "idle" && state.kind !== "ended";
}

export class ConnectionExpectation {
  #games = 0;
  #socket: ConnectionState = { kind: "idle" };
  #last = false;
  readonly #listeners = new Set<(expected: boolean) => void>();

  expected(): boolean {
    return this.#games > 0 && socketExpected(this.#socket);
  }

  onChange(listener: (expected: boolean) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** The socket's state changed. */
  socket(state: ConnectionState): void {
    this.#socket = state;
    this.#notify();
  }

  /** A game screen opened. Call the result when it closes. */
  follow(): () => void {
    this.#games++;
    this.#notify();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.#games--;
      this.#notify();
    };
  }

  #notify(): void {
    const now = this.expected();
    if (now === this.#last) return;
    this.#last = now;
    for (const listener of [...this.#listeners]) listener(now);
  }
}
