// Which full-screen moments of the game the viewer has closed: the pause, the
// rest and the start of a day. A takeover stays closed for the pause or the
// rest it belongs to (its key names it) and comes back when the viewer asks
// for it from the strip. The runtime makes `closed` reactive.
type Listener = () => void;

export class Takeovers {
  #closed: ReadonlySet<string> = new Set();
  readonly #listeners = new Set<Listener>();

  get closed(): ReadonlySet<string> {
    return this.#closed;
  }

  onChange(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  close(key: string): void {
    this.#set(new Set([...this.#closed, key]));
  }

  open(key: string): void {
    const next = new Set(this.#closed);
    next.delete(key);
    this.#set(next);
  }

  #set(next: ReadonlySet<string>): void {
    this.#closed = next;
    for (const listener of [...this.#listeners]) listener();
  }
}
