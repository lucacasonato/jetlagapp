// Detects an on-screen keyboard so a bottom bar drawn in the page can get out
// of its way (04 §3.5; SPK-S5). A native tab bar needs none of this: the shell
// sets `--wp-inset-bottom` to 0 while the keyboard covers it.
//
// The shells (iOS and Android) report the keyboard themselves: they set
// `--wp-keyboard-inset` on `<html>` before the page runs and fire
// `keyboardinset` on `window` when it changes. Their web views never resize
// for it. In a browser the visual viewport shrinks for the keyboard (on iOS 26
// only it, so a bar fixed to the bottom floats over the keyboard), so it is
// shorter than the tallest one seen at this width while a text field has
// focus.

/** A visual viewport shorter than the baseline by this much is a keyboard. */
export const KEYBOARD_MIN_HEIGHT = 120;

export function keyboardCovers(
  baseline: number,
  visualHeight: number,
  editableFocused: boolean,
  threshold: number = KEYBOARD_MIN_HEIGHT,
): boolean {
  return editableFocused && baseline - visualHeight > threshold;
}

/** Elements that open a keyboard when focused. */
export function isEditable(element: Element | null): boolean {
  if (!(element instanceof HTMLElement)) return false;
  if (element.isContentEditable) return true;
  if (element instanceof HTMLTextAreaElement) return true;
  if (element instanceof HTMLInputElement) {
    return ![
      "button",
      "checkbox",
      "radio",
      "range",
      "submit",
      "reset",
      "file",
      "image",
      "color",
    ]
      .includes(element.type);
  }
  return false;
}

/**
 * Calls `onChange` when the keyboard opens or closes. Only on touch devices:
 * a desktop window that is made short is not a keyboard. Returns the function
 * that stops listening.
 */
export function watchKeyboard(onChange: (open: boolean) => void): () => void {
  if (typeof document === "undefined") return () => {};
  if (shellReportsKeyboard()) {
    let open = false;
    const onInset = (event: Event): void => {
      const next = (event as CustomEvent<KeyboardInsetDetail>).detail.bottom >
        KEYBOARD_MIN_HEIGHT;
      if (next === open) return;
      open = next;
      onChange(open);
    };
    globalThis.addEventListener("keyboardinset", onInset);
    return () => globalThis.removeEventListener("keyboardinset", onInset);
  }
  if (!matchMedia("(pointer: coarse)").matches) return () => {};
  const viewport = globalThis.visualViewport;
  let width = globalThis.innerWidth;
  let baseline = Math.max(globalThis.innerHeight, viewport?.height ?? 0);
  let open = false;

  const evaluate = (): void => {
    const height = viewport?.height ?? globalThis.innerHeight;
    if (globalThis.innerWidth !== width) {
      // A turn of the device: measure again.
      width = globalThis.innerWidth;
      baseline = Math.max(globalThis.innerHeight, height);
    } else {
      baseline = Math.max(baseline, globalThis.innerHeight, height);
    }
    const next = keyboardCovers(
      baseline,
      height,
      isEditable(document.activeElement),
    );
    if (next !== open) {
      open = next;
      onChange(open);
    }
  };

  viewport?.addEventListener("resize", evaluate);
  globalThis.addEventListener("resize", evaluate);
  document.addEventListener("focusin", evaluate);
  document.addEventListener("focusout", evaluate);
  return () => {
    viewport?.removeEventListener("resize", evaluate);
    globalThis.removeEventListener("resize", evaluate);
    document.removeEventListener("focusin", evaluate);
    document.removeEventListener("focusout", evaluate);
  };
}

/** The `keyboardinset` event's detail: the inset and its animation, in seconds. */
interface KeyboardInsetDetail {
  bottom: number;
  duration: number;
}

/** A shell sets `--wp-keyboard-inset` on `<html>` before the page runs. */
function shellReportsKeyboard(): boolean {
  return document.documentElement.style.getPropertyValue(
    "--wp-keyboard-inset",
  ) !== "";
}

/** How far a keyboard reaches into the layout viewport from its bottom edge. */
export function keyboardInset(
  layoutHeight: number,
  visualHeight: number,
  visualTop: number,
): number {
  return Math.max(0, Math.round(layoutHeight - visualHeight - visualTop));
}

/**
 * Tracks `--wp-keyboard-inset`: how far an on-screen keyboard reaches into
 * the page from its bottom edge. A screen's scrolling body pads by it
 * (`StackScreen`), so its content and actions sit above the keyboard and the
 * page itself never scrolls.
 *
 * The shells (iOS and Android) set the variable on `<html>` themselves, with
 * `--wp-keyboard-duration`, and keep the web view from resizing or scrolling
 * for the keyboard; `onMeasure` is not called then. Elsewhere the inset is
 * read from the visual viewport and handed to `onMeasure`, which sets the
 * variable on an element around the screens: on iOS Safari and Chrome on
 * Android only the visual viewport shrinks.
 *
 * A focused field the keyboard covers is scrolled into view inside its own
 * container (the body's `scroll-padding` keeps it above the keyboard).
 * Returns the function that stops.
 */
export function watchKeyboardInset(
  onMeasure: (inset: number) => void,
): () => void {
  if (typeof document === "undefined") return () => {};
  let inset = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const reveal = (delay: number): void => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const active = document.activeElement;
      if (inset > 0 && active !== null && isEditable(active)) {
        active.scrollIntoView({ block: "nearest", inline: "nearest" });
      }
    }, delay);
  };
  // Another field while the keyboard stays open.
  const onFocus = (): void => {
    if (inset > 0) reveal(0);
  };
  document.addEventListener("focusin", onFocus);

  if (shellReportsKeyboard()) {
    const onInset = (event: Event): void => {
      const { bottom, duration } =
        (event as CustomEvent<KeyboardInsetDetail>).detail;
      inset = bottom;
      // Once the body's padding has grown with the keyboard.
      if (inset > 0) reveal(duration * 1000);
    };
    globalThis.addEventListener("keyboardinset", onInset);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("focusin", onFocus);
      globalThis.removeEventListener("keyboardinset", onInset);
    };
  }

  const viewport = globalThis.visualViewport;
  if (
    viewport === null || viewport === undefined ||
    !matchMedia("(pointer: coarse)").matches
  ) {
    return () => document.removeEventListener("focusin", onFocus);
  }
  let width = globalThis.innerWidth;
  let baseline = Math.max(globalThis.innerHeight, viewport.height);
  let frame = 0;
  const evaluate = (): void => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      if (globalThis.innerWidth !== width) {
        width = globalThis.innerWidth;
        baseline = Math.max(globalThis.innerHeight, viewport.height);
      } else {
        baseline = Math.max(baseline, globalThis.innerHeight, viewport.height);
      }
      const open = keyboardCovers(
        baseline,
        viewport.height,
        isEditable(document.activeElement),
      );
      const next = open
        ? keyboardInset(
          globalThis.innerHeight,
          viewport.height,
          viewport.offsetTop,
        )
        : 0;
      if (next === inset) return;
      inset = next;
      onMeasure(inset);
      if (inset > 0) reveal(0);
    });
  };
  viewport.addEventListener("resize", evaluate);
  viewport.addEventListener("scroll", evaluate);
  document.addEventListener("focusin", evaluate);
  document.addEventListener("focusout", evaluate);
  return () => {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    viewport.removeEventListener("resize", evaluate);
    viewport.removeEventListener("scroll", evaluate);
    document.removeEventListener("focusin", onFocus);
    document.removeEventListener("focusin", evaluate);
    document.removeEventListener("focusout", evaluate);
  };
}
