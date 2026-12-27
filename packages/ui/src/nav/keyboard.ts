// Detects an on-screen keyboard so a bottom bar drawn in the page can get out
// of its way (04 §3.5; SPK-S5). A native tab bar needs none of this: the shell
// sets `--wp-inset-bottom` to 0 while the keyboard covers it.
//
// On iOS 26 the layout viewport stays full height and only the visual
// viewport shrinks, so a bar fixed to the bottom floats over the keyboard. On
// Android with `adjustResize` both shrink. In both cases the visual viewport
// is shorter than the tallest one seen at this width, and a text field has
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
  if (
    typeof document === "undefined" || !matchMedia("(pointer: coarse)").matches
  ) {
    return () => {};
  }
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

/** How far a keyboard reaches into the layout viewport from its bottom edge. */
export function keyboardInset(
  layoutHeight: number,
  visualHeight: number,
  visualTop: number,
): number {
  return Math.max(0, Math.round(layoutHeight - visualHeight - visualTop));
}

/**
 * How far a scroller must scroll down (positive) or up (negative) to show a
 * field between its top and its bottom less `padEnd` (the keyboard).
 */
export function revealDelta(
  field: { readonly top: number; readonly bottom: number },
  scroller: { readonly top: number; readonly bottom: number },
  padEnd: number,
): number {
  const bottom = scroller.bottom - padEnd;
  if (field.bottom > bottom) {
    return Math.min(field.bottom - bottom, field.top - scroller.top);
  }
  if (field.top < scroller.top) return field.top - scroller.top;
  return 0;
}

/**
 * Scrolls the nearest vertical scroller so `element` sits above the keyboard
 * (its `scroll-padding-block-end`). Only that scroller, and only vertically:
 * `scrollIntoView` would also move clipped ancestors sideways, such as the
 * stack while a screen slides in.
 */
function revealInScroller(element: Element): void {
  let scroller = element.parentElement;
  while (scroller !== null) {
    const style = getComputedStyle(scroller);
    if (
      /(auto|scroll)/.test(style.overflowY) &&
      scroller.scrollHeight > scroller.clientHeight
    ) {
      const delta = revealDelta(
        element.getBoundingClientRect(),
        scroller.getBoundingClientRect(),
        pixels(style.scrollPaddingBlockEnd),
      );
      if (delta !== 0) scroller.scrollTop += delta;
      return;
    }
    scroller = scroller.parentElement;
  }
}

/** How long a guessed keyboard height waits for the shell to confirm it. */
const REPORT_WAIT_MS = 1500;

/** A CSS pixel length such as `336px`; 0 for anything else. */
export function pixels(value: string): number {
  const n = Number.parseFloat(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * Tracks `--wp-keyboard-inset`: how far an on-screen keyboard reaches into
 * the page from its bottom edge. `onMeasure` gets each new value and sets the
 * variable on an element around the screens. A screen's scrolling body pads
 * by it (`StackScreen`, with the keyboard's own `--wp-keyboard-duration` and
 * `--wp-keyboard-easing`), so its content and actions sit above the keyboard
 * and the page itself never scrolls.
 *
 * The iOS shell reports the keyboard (`keyboardinset` events and the
 * variables on `<html>`) and keeps the web view from scrolling for it.
 * Elsewhere the inset is read from the visual viewport: on iOS Safari and
 * Chrome on Android only the visual viewport shrinks; with `adjustResize`
 * (the Android shell) both do, which leaves the inset at 0.
 *
 * A focused field the keyboard covers is scrolled into view inside its own
 * container (the body's `scroll-padding` keeps it above the keyboard).
 * Returns the function that stops.
 */
export function watchKeyboardInset(
  onMeasure: (inset: number) => void,
): () => void {
  if (typeof document === "undefined") return () => {};
  const root = document.documentElement;
  let inset = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const reveal = (delay: number): void => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const active = document.activeElement;
      if (inset > 0 && active !== null && isEditable(active)) {
        revealInScroller(active);
      }
    }, delay);
  };
  // Another field while the keyboard stays open.
  const onFocus = (): void => {
    if (inset > 0) reveal(0);
  };
  document.addEventListener("focusin", onFocus);

  if (root.style.getPropertyValue("--wp-keyboard-inset") !== "") {
    // The shell's report arrives a little after the keyboard starts to move,
    // later while the page is busy. So the page moves first: a field that
    // takes focus opens the keyboard to the height it had last time, and
    // leaving the fields closes it. The report then corrects the height.
    let reported = 0;
    let fallback: ReturnType<typeof setTimeout> | undefined;
    const apply = (next: number): void => {
      if (next === inset) return;
      inset = next;
      onMeasure(next);
    };
    // A keyboard that did not come or go as expected (a hardware keyboard):
    // back to what the shell last said.
    const expectReport = (): void => {
      clearTimeout(fallback);
      fallback = setTimeout(() => apply(reported), REPORT_WAIT_MS);
    };
    const onInset = (event: Event): void => {
      const { bottom, duration } =
        (event as CustomEvent<{ bottom: number; duration: number }>).detail;
      clearTimeout(fallback);
      reported = bottom;
      apply(bottom);
      // Once the body's padding has grown with the keyboard.
      if (bottom > 0) reveal(duration * 1000);
    };
    const onFieldFocus = (event: FocusEvent): void => {
      if (inset > 0 || !(event.target instanceof Element)) return;
      if (!isEditable(event.target)) return;
      const expected = pixels(
        root.style.getPropertyValue("--wp-keyboard-expected"),
      );
      if (expected === 0) return;
      apply(expected);
      expectReport();
    };
    const onFieldBlur = (event: FocusEvent): void => {
      if (inset === 0) return;
      const next = event.relatedTarget;
      if (next instanceof Element && isEditable(next)) return;
      apply(0);
      expectReport();
    };
    globalThis.addEventListener("keyboardinset", onInset);
    document.addEventListener("focusin", onFieldFocus);
    document.addEventListener("focusout", onFieldBlur);
    return () => {
      clearTimeout(timer);
      clearTimeout(fallback);
      document.removeEventListener("focusin", onFocus);
      document.removeEventListener("focusin", onFieldFocus);
      document.removeEventListener("focusout", onFieldBlur);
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
