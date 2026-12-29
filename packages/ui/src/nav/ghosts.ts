// Snapshots of the screens a push left behind (04 §3.5).
//
// The router mounts one screen at a time, so when the top screen is dragged
// away (or animates out) nothing is below it. A ghost is a static copy of the
// screen the user left, taken before the navigation. `StackHost` shows it
// below the top screen while a back gesture or an animated pop runs, shifted
// and dimmed as the screen below is on iOS. The real screen mounts when the
// pop is done.
//
// Which ghost is below is decided by the history, never by what a screen says
// its parent is: a screen can be reached from another layout or tab, and back
// goes to the entry before it. `GhostTrail` keeps one ghost per history entry.
// Without a ghost for the entry below there is no parallax.

/** A screen copy and the scroll position its body had. */
export interface Ghost {
  readonly node: HTMLElement;
  readonly scroll: number;
}

/** How many entries around the current one keep a ghost. */
const REACH = 8;
/** How long a pop waits for the screen it returns to. */
const ARRIVAL_MS = 2000;

/**
 * The ghosts of a history, by entry position. The router calls `leaving` before
 * each navigation and `arrived` after it, with the position of the entry now
 * shown (any increasing number, one step per entry; `undefined` when the
 * router cannot say, which forgets everything).
 */
export class GhostTrail {
  readonly #capture: () => Ghost | undefined;
  readonly #entries = new Map<number, Ghost>();
  #index: number | undefined;
  #pending: Ghost | undefined;

  constructor(capture: () => Ghost | undefined = captureGhost) {
    this.#capture = capture;
  }

  /** Before a navigation: copies the screen that is about to go. */
  leaving(): void {
    this.#pending = this.#capture();
  }

  /**
   * After a navigation. `traversal`: it went along the history (back or
   * forward) instead of adding or replacing an entry.
   */
  arrived(index: number | undefined, traversal: boolean): void {
    const from = this.#index;
    const copy = this.#pending;
    this.#pending = undefined;
    this.#index = index;
    if (index === undefined) {
      this.#entries.clear();
      return;
    }
    if (from === undefined) return;
    if (traversal) {
      // The entry left is unchanged: keep the fresh copy for a later return.
      this.#keep(from, copy);
    } else if (index > from) {
      // A push: the entries ahead are gone, and the screen left is below.
      for (const key of [...this.#entries.keys()]) {
        if (key > from) this.#entries.delete(key);
      }
      this.#keep(from, copy);
    } else {
      // A replace: this entry now shows another screen.
      this.#entries.delete(index);
    }
    for (const key of [...this.#entries.keys()]) {
      if (Math.abs(key - index) > REACH) this.#entries.delete(key);
    }
  }

  /** Forgets every copy: the screens belonged to someone who left. */
  clear(): void {
    this.#entries.clear();
    this.#pending = undefined;
  }

  /** The ghost of the entry before the current one, if there is a true one. */
  below(): Ghost | undefined {
    return this.#index === undefined
      ? undefined
      : this.#entries.get(this.#index - 1);
  }

  #keep(index: number, copy: Ghost | undefined): void {
    if (copy === undefined) this.#entries.delete(index);
    else this.#entries.set(index, copy);
  }
}

let source: (() => Ghost | undefined) | undefined;

/**
 * Says where the host finds the ghost of the screen below. The router sets it
 * once. Returns a function that removes it.
 */
export function setGhostSource(next: () => Ghost | undefined): () => void {
  source = next;
  return () => {
    if (source === next) source = undefined;
  };
}

/** The ghost of the screen below, or `undefined`: then nothing is shown. */
export function currentGhost(): Ghost | undefined {
  return source?.();
}

/**
 * Copies the screen on top of the page, for a navigation that leaves it.
 * Call it before the router navigates. `undefined` without a screen.
 */
export function captureGhost(): Ghost | undefined {
  if (typeof document === "undefined") return undefined;
  const screens = document.querySelectorAll<HTMLElement>(
    "[data-stack-host] > [data-stack-screen]",
  );
  const top = screens.item(screens.length - 1) as HTMLElement | null;
  if (top === null) return undefined;
  const scroll = top.querySelector<HTMLElement>("[data-stack-body]")
    ?.scrollTop ?? 0;
  return { node: copyOf(top), scroll };
}

/** A copy that cannot be reached, focused, announced or animated. */
function copyOf(screen: HTMLElement): HTMLElement {
  const copy = screen.cloneNode(true) as HTMLElement;
  for (
    const name of [
      "data-stack-screen",
      "data-screen-id",
      "data-enter",
      "data-moving",
      "data-previewing",
      "data-leaving",
    ]
  ) {
    copy.removeAttribute(name);
  }
  copy.setAttribute("data-stack-ghost", "");
  copy.setAttribute("aria-hidden", "true");
  copy.setAttribute("inert", "");
  // The edge strip and the catcher belong to the live screen.
  for (const part of copy.querySelectorAll("[data-edge], [data-catcher]")) {
    part.remove();
  }
  for (const element of [copy, ...copy.querySelectorAll("[id], [tabindex]")]) {
    element.removeAttribute("id");
    element.removeAttribute("tabindex");
  }
  return copy;
}

// A pop that animated the screen away says so, and the screen it returns to
// does not enter again: the ghost was already in place.
let arrival: ReturnType<typeof setTimeout> | undefined;

/** Called when an animated pop is about to show the screen below. */
export function markPopArrival(): void {
  if (arrival !== undefined) clearTimeout(arrival);
  arrival = setTimeout(() => {
    arrival = undefined;
  }, ARRIVAL_MS);
}

/** Whether the screen mounting now is the one an animated pop returns to. */
export function takePopArrival(): boolean {
  if (arrival === undefined) return false;
  clearTimeout(arrival);
  arrival = undefined;
  return true;
}
