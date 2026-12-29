// Focus helpers for overlays (04 §4.3): finding what can take focus, keeping
// Tab inside a layer, and choosing where focus lands when a layer opens.

const FOCUSABLE = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
  "[contenteditable='true']",
].join(",");

function isVisible(element: HTMLElement): boolean {
  if (element.hidden || element.closest("[inert]") !== null) return false;
  return element.getClientRects().length > 0;
}

/** Elements inside `root` that Tab reaches, in DOM order. */
export function focusables(root: Element): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    isVisible,
  );
}

/** Wraps Tab and Shift+Tab at the ends of `root`. Returns whether it acted. */
export function trapTab(event: KeyboardEvent, root: HTMLElement): boolean {
  if (event.key !== "Tab") return false;
  const items = focusables(root);
  const first = items[0];
  const last = items[items.length - 1];
  if (first === undefined || last === undefined) {
    event.preventDefault();
    root.focus();
    return true;
  }
  const active = document.activeElement;
  if (event.shiftKey && (active === first || active === root)) {
    event.preventDefault();
    last.focus();
    return true;
  }
  if (!event.shiftKey && active === last) {
    event.preventDefault();
    first.focus();
    return true;
  }
  if (active === null || !root.contains(active)) {
    event.preventDefault();
    first.focus();
    return true;
  }
  return false;
}

/** Marks the element that gets focus when its layer opens. */
export const INITIAL_FOCUS_ATTRIBUTE = "data-initial-focus";

/**
 * Moves focus into a layer: the element marked `data-initial-focus`, else the
 * first focusable element, else the panel itself (`data-overlay-panel`, which
 * has `tabindex="-1"`).
 * It does not scroll: the layer places its content itself, and a panel that is
 * still sliding in from off screen would otherwise scroll its frame (an
 * `overflow: hidden` box scrolls for focus too) and stand out of place.
 */
export function focusInitial(layer: HTMLElement): void {
  const marked = layer.querySelector<HTMLElement>(
    `[${INITIAL_FOCUS_ATTRIBUTE}]`,
  );
  if (marked !== null) {
    // The mark may sit on a wrapper around the control.
    // A mark with a tabindex (a heading with `-1`) takes focus itself.
    const target = marked.matches(FOCUSABLE) || marked.hasAttribute("tabindex")
      ? marked
      : focusables(marked)[0];
    if (target !== undefined && isVisible(target)) {
      target.focus({ preventScroll: true });
      return;
    }
  }
  const first = focusables(layer)[0];
  if (first !== undefined) {
    first.focus({ preventScroll: true });
    return;
  }
  layer.querySelector<HTMLElement>("[data-overlay-panel]")?.focus({
    preventScroll: true,
  });
}

/**
 * Puts focus back where it was, if that element is still in the page. The
 * page stays where it is: the element was in sight when the layer opened,
 * and scrolling to it would jump everything under a layer that is still
 * fading out.
 */
export function restoreFocus(target: HTMLElement | null): void {
  if (target !== null && target.isConnected) {
    target.focus({ preventScroll: true });
  }
}
