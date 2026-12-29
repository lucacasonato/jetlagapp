// What belongs to the signed-in person, and the one place that lets go of it.
//
// The app builds its clients once, at boot, and keeps them for the life of the
// page. Most of what they hold is the account's: the unlock grants, the
// profile, the offline store and its outbox, the socket and its subscriptions,
// the map links, the files being sent. When the account changes (a sign-out,
// a session the server ended, another account taking the session) none of it
// may reach the next one. A leak is a privacy bug (unlocked rules shown to an
// account that has not unlocked them) and a hang (a promise tied to the old
// session that never answers the new one).
//
// So every piece of per-account state registers a reset here, where it is
// built. `observe` is told who is signed in; when a person is left behind, it
// runs every reset, synchronously and before any other listener of the
// session hears the change. What needs time (emptying the device's store)
// returns a promise, and `settled()` waits for all of them: whatever opens
// the next account's store waits for it.
//
// A new piece of per-account state gets a `register` call where it is built
// (`app.ts`). A full page load does not do the same job: the session also
// ends without one (the server refuses a refresh), another account can take
// the session on the same page, and a load leaves the device's own store and
// storage as they were.

/** The signed-in account's id, or `null` when nobody is. */
export type Identity = string | null;

/**
 * Lets go of what one piece holds. It is told who left and who took over. A
 * promise is waited for by `settled()`.
 */
export type Reset = (change: Switch) => void | Promise<void>;

/** An account was left behind. */
export interface Switch {
  readonly from: string;
  /** `null` when nobody took its place (sign-out, or the session ended). */
  readonly to: Identity;
  /** Counts the switches; work started before one is stale after it. */
  readonly epoch: number;
}

export interface UserScopeOptions {
  /** Who is signed in when the scope starts. */
  readonly identity?: Identity;
  /** A reset that threw or failed. The others still ran. */
  readonly report?: (error: unknown, name: string) => void;
}

export class UserScope {
  readonly #resets = new Map<string, Reset>();
  readonly #listeners = new Set<(change: Switch) => void>();
  readonly #report: (error: unknown, name: string) => void;
  #identity: Identity;
  #epoch = 0;
  #running = new Set<Promise<void>>();

  constructor(options: UserScopeOptions = {}) {
    this.#identity = options.identity ?? null;
    this.#report = options.report ?? (() => {});
  }

  /**
   * Registers what one piece does to let go. The name says which piece, for
   * the report of a reset that failed; two pieces never share one. Returns
   * the unregister.
   */
  register(name: string, reset: Reset): () => void {
    if (this.#resets.has(name)) {
      throw new Error(`user scope: "${name}" is registered twice`);
    }
    this.#resets.set(name, reset);
    return () => {
      if (this.#resets.get(name) === reset) this.#resets.delete(name);
    };
  }

  /** The names of what is registered, in the order they reset. */
  names(): string[] {
    return [...this.#resets.keys()];
  }

  /** Who the scope holds state for. */
  identity(): Identity {
    return this.#identity;
  }

  /** How many accounts have been left behind. */
  epoch(): number {
    return this.#epoch;
  }

  /** Whether work that began in `epoch` still belongs to the account. */
  isCurrent(epoch: number): boolean {
    return epoch === this.#epoch;
  }

  /**
   * Called after a reset has started, with who took over. Only for what shows
   * the account (the screens start again for a new one).
   */
  onSwitch(listener: (change: Switch) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /**
   * Told who is signed in now, by the session. Leaving an account runs every
   * reset before this returns. A first sign-in (nobody before) has nothing to
   * let go of, and the same account again (a new token) changes nothing.
   */
  observe(next: Identity): Switch | undefined {
    const from = this.#identity;
    if (next === from) return undefined;
    this.#identity = next;
    if (from === null) return undefined;
    return this.#leave(from, next);
  }

  /**
   * Resolves when every reset that has started by now has finished, even a
   * failed one. A reset that starts later is not waited for: work that waits
   * here and a reset that waits for that work could otherwise wait on each
   * other.
   */
  async settled(): Promise<void> {
    await Promise.allSettled([...this.#running]);
  }

  #leave(from: string, to: Identity): Switch {
    this.#epoch += 1;
    const change: Switch = { from, to, epoch: this.#epoch };
    // Last registered first: what was built on another piece lets go before it.
    for (const [name, reset] of [...this.#resets].reverse()) {
      this.#run(name, reset, change);
    }
    for (const listener of [...this.#listeners]) {
      try {
        listener(change);
      } catch (error) {
        this.#report(error, "onSwitch");
      }
    }
    return change;
  }

  #run(name: string, reset: Reset, change: Switch): void {
    let result: void | Promise<void>;
    try {
      result = reset(change);
    } catch (error) {
      this.#report(error, name);
      return;
    }
    if (result === undefined) return;
    const running: Promise<void> = Promise.resolve(result).catch((error) => {
      this.#report(error, name);
    }).finally(() => {
      this.#running.delete(running);
    });
    this.#running.add(running);
  }
}
