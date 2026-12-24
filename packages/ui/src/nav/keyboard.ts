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
