// Browser back and the back chain (03 §1.2, 04 §3.5). `handleBack()` closes an
// open dialog or sheet, and lets a screen with unsent changes say no. The
// router calls it for every `popstate`:
//
// - A dialog, a sheet or a vetoing handler took it: the navigation is
//   cancelled, so the URL stays and the layer is what went away.
// - The top `StackScreen` took it: its `onBack` runs while the popstate is
//   already navigating, so it must not navigate again (`pop` does nothing then).
// - Nobody took it: the router goes back as the browser does.
//
// A back button or gesture inside the app goes the other way: `handleBack()`
// reaches the screen's `onBack`, which calls `pop`. That navigates, and the
// popstate it causes skips the chain, as it has already run.

export type BackResult = "handled" | "default";

export interface RouterBackDeps {
  /** `history.back()`. */
  back(): void;
  /** Goes to a path without adding a history entry. */
  replace(path: string): void;
  /** The back chain of `@jetlag/ui`. */
  handleBack(): BackResult;
  /**
   * The iOS shell's native stack pops instead. `true` when it took
   * the pop; the router follows when the shell says it is done.
   */
  nativePop?(): boolean;
}

export class RouterBack {
  readonly #deps: RouterBackDeps;
  /** Entries this page has pushed since it was opened. */
  #depth = 0;
  /** `pop` started a history navigation: the next popstate is its own. */
  #own = false;
  #inPopstate = false;
  #popped = false;

  constructor(deps: RouterBackDeps) {
    this.#deps = deps;
  }

  /** `beforeNavigate` of the router. */
  beforeNavigate(navigation: { type: string; cancel(): void }): void {
    if (navigation.type !== "popstate") return;
    if (this.#own) {
      this.#own = false;
      return;
    }
    this.#inPopstate = true;
    this.#popped = false;
    let result: BackResult;
    try {
      result = this.#deps.handleBack();
    } finally {
      this.#inPopstate = false;
    }
    if (result === "handled" && !this.#popped) navigation.cancel();
  }

  /** `afterNavigate` of the router. Keeps count of what back can reach. */
  afterNavigate(
    navigation: { type: string | null; delta?: number | undefined },
  ): void {
    this.#own = false;
    switch (navigation.type) {
      case "link":
      case "goto":
        this.#depth += 1;
        break;
      case "popstate":
        this.#depth = Math.max(0, this.#depth + (navigation.delta ?? -1));
        break;
      default:
        break;
    }
  }

  /** Whether history has an earlier entry of this app. */
  get canGoBack(): boolean {
    return this.#depth > 0;
  }

  /**
   * What a screen's `onBack` does. Back in history if this page has been
   * navigated within, else `fallback` (the parent screen), replacing the entry.
   */
  pop(fallback: string | undefined): void {
    if (this.#inPopstate) {
      this.#popped = true;
      return;
    }
    if (this.#deps.nativePop?.() === true) return;
    if (this.#depth > 0) {
      this.#own = true;
      this.#deps.back();
    } else if (fallback !== undefined) {
      this.#deps.replace(fallback);
    }
  }

  /** The next popstate is the native stack's own. */
  skipNext(): void {
    this.#own = true;
  }
}
