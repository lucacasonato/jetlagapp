import { getContext, setContext } from "svelte";

// Which full-screen overlays are open (04 §5.3): a takeover (the pause, the
// rest, the start of a day, the end of a game), the media viewer and the photo
// editor. They cover the app, so the navigation has to go: the web bars hide
// and the shell hides its native tab bar, or an action at the bottom of the
// overlay would sit under a bar that is not part of it.
//
// An overlay registers while it is open. The count is what counts, not a flag:
// one overlay can open while another is closing, or over another, and the bar
// returns only when the last one has gone. Sheets and dialogs are not
// registered here: they are modal layers (below).
//
// A modal layer (a sheet, a dialog, the reaction focus layer) covers the
// bottom bar but not the side navigation: on a phone an iOS sheet, an Android
// modal bottom sheet and a web dialog all sit over the tab bar, so the bar
// hides while one is open (`bottomBarHidden`). On a wide window the sidebar or
// the rail stays, under the scrim, as it does under any dialog. `Overlay`
// registers every modal layer, so no sheet or dialog does it by itself.
//
// A blocking takeover (a pause, a rest, the start of a day, the end of a game)
// also asks everything transient to go: menus, popovers, dismissible sheets
// and dialogs, the reaction focus layer, and the keyboard. Those layers
// subscribe with `onDismissTransients` and close as Escape would close them.
// The media viewer and the photo editor are not transient: they stay open
// under the takeover (it sits above every layer), so a photo being edited is
// not lost to a pause.

type Listener = () => void;

export class FullScreenOverlays {
  #open = 0;
  #modal = 0;
  #reclaim = 0;
  readonly #listeners = new Set<Listener>();
  readonly #barListeners = new Set<Listener>();
  readonly #dismissers = new Set<Listener>();

  /** How many full-screen overlays are open. */
  get count(): number {
    return this.#open;
  }

  /** True while at least one is open: the navigation stays out of the way. */
  get active(): boolean {
    return this.#open > 0;
  }

  /**
   * True while an open one is a page of its own (a flow such as creating a
   * room) rather than a layer over the app: the web bottom bar then gives up
   * its room too, and the page reaches the bottom of the window.
   */
  get reclaimsBar(): boolean {
    return this.#reclaim > 0;
  }

  /**
   * Counts one overlay as open. Returns the function that takes it back,
   * which counts once however often it is called. With `reclaimBar`, the
   * overlay is a page: the bar leaves its room as well as its picture.
   */
  register(options: { readonly reclaimBar?: boolean } = {}): () => void {
    let released = false;
    const reclaim = options.reclaimBar === true ? 1 : 0;
    this.#set(this.#open + 1, this.#reclaim + reclaim);
    return () => {
      if (released) return;
      released = true;
      this.#set(this.#open - 1, this.#reclaim - reclaim);
    };
  }

  /** True while the bottom bar (the tab bar, the navigation bar) must not show. */
  get bottomBarHidden(): boolean {
    return this.#open > 0 || this.#modal > 0;
  }

  /**
   * Counts one modal layer as open. It hides the bottom bar only. Returns the
   * function that takes it back, which counts once however often it is called.
   */
  registerModal(): () => void {
    let released = false;
    this.#setModal(this.#modal + 1);
    return () => {
      if (released) return;
      released = true;
      this.#setModal(this.#modal - 1);
    };
  }

  /** Calls `listener` whenever `bottomBarHidden` turns on or off. Returns the unsubscribe. */
  onBottomBarChange(listener: (hidden: boolean) => void): () => void {
    const wrapped: Listener = () => listener(this.bottomBarHidden);
    this.#barListeners.add(wrapped);
    return () => this.#barListeners.delete(wrapped);
  }

  /** Calls `listener` whenever `active` turns on or off. Returns the unsubscribe. */
  onActiveChange(listener: (active: boolean) => void): () => void {
    const wrapped: Listener = () => listener(this.active);
    this.#listeners.add(wrapped);
    return () => this.#listeners.delete(wrapped);
  }

  /**
   * Asks every transient layer to close, and puts the keyboard away. Called
   * as a blocking takeover opens.
   */
  dismissTransients(): void {
    for (const dismiss of [...this.#dismissers]) dismiss();
    if (typeof document === "undefined") return;
    const focused = document.activeElement;
    if (
      focused instanceof HTMLElement &&
      (focused instanceof HTMLInputElement ||
        focused instanceof HTMLTextAreaElement || focused.isContentEditable)
    ) {
      focused.blur();
    }
  }

  /** Calls `dismiss` when a blocking takeover opens. Returns the unsubscribe. */
  onDismissTransients(dismiss: () => void): () => void {
    this.#dismissers.add(dismiss);
    return () => this.#dismissers.delete(dismiss);
  }

  #set(next: number, reclaim: number = this.#reclaim): void {
    const was = this.#open > 0;
    const barWas = this.bottomBarHidden;
    const reclaimed = this.#reclaim > 0;
    this.#open = next;
    this.#reclaim = reclaim;
    if (was !== next > 0 || reclaimed !== reclaim > 0) {
      for (const listener of [...this.#listeners]) listener();
    }
    this.#barChanged(barWas);
  }

  #setModal(next: number): void {
    const barWas = this.bottomBarHidden;
    this.#modal = next;
    this.#barChanged(barWas);
  }

  #barChanged(was: boolean): void {
    if (was === this.bottomBarHidden) return;
    for (const listener of [...this.#barListeners]) listener();
  }
}

const KEY = Symbol("jetlag.fullScreen");

/** The app gives every component below it the one registry. */
export function setFullScreenOverlays(value: FullScreenOverlays): void {
  setContext(KEY, value);
}

/** The registry, or `undefined` outside a provider (the gallery, most tests). */
export function getFullScreenOverlays(): FullScreenOverlays | undefined {
  return getContext<FullScreenOverlays | undefined>(KEY);
}
