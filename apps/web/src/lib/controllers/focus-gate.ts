// Holds back `focus()` calls while the native stack moves the web view to
// another screen. A screen that focuses a field as it mounts would otherwise
// raise the keyboard over the screen that is leaving. The held calls are made
// in order when the gate opens, once the web view is on the screen they
// belong to.

/** The part of an element `FocusGate` needs. */
export interface Focusable {
  focus(options?: FocusOptions): void;
  readonly isConnected: boolean;
}

interface Held {
  readonly el: Focusable;
  readonly options?: FocusOptions;
}

export class FocusGate {
  readonly #proto: { focus(this: Focusable, options?: FocusOptions): void };
  readonly #original: (this: Focusable, options?: FocusOptions) => void;
  #closed = false;
  #held: Held[] = [];

  /** `proto` is `HTMLElement.prototype`, or a stand-in in tests. */
  constructor(proto: { focus(this: Focusable, options?: FocusOptions): void }) {
    this.#proto = proto;
    this.#original = proto.focus;
    const focus = (el: Focusable, options?: FocusOptions): void => {
      if (this.#closed) {
        this.#held.push(options === undefined ? { el } : { el, options });
        return;
      }
      this.#original.call(el, options);
    };
    proto.focus = function (this: Focusable, options?: FocusOptions): void {
      focus(this, options);
    };
  }

  get closed(): boolean {
    return this.#closed;
  }

  close(): void {
    this.#closed = true;
  }

  /** Opens the gate and makes the held calls whose element is still there. */
  open(): void {
    if (!this.#closed) return;
    this.#closed = false;
    const held = this.#held;
    this.#held = [];
    for (const { el, options } of held) {
      if (el.isConnected) this.#original.call(el, options);
    }
  }

  /** Puts `focus` back as it was. */
  dispose(): void {
    this.#proto.focus = this.#original;
  }
}
