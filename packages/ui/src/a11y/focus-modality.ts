// One policy for when the focus ring shows (04 §2.11). The ring is for people
// who move focus with the keyboard. It stays hidden after a click or a tap and
// when the app moves focus itself (an overlay opening, a heading taking focus),
// and it shows as soon as the person presses a navigation key.
//
// The browser's own `:focus-visible` is not enough: it always matches a text
// field, even one that was just clicked. So the last way the person gave
// input is written on the root element as `data-input="pointer"` or
// `"keyboard"`, and `tokens.css` turns the ring colours transparent while it
// is `pointer`. Without this script the attribute is absent and the ring
// shows, which is the safe default.

export type InputModality = "pointer" | "keyboard";

/** Keys that mean "I am moving around with the keyboard". Typing does not. */
const NAVIGATION_KEYS: ReadonlySet<string> = new Set([
  "Tab",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "Enter",
  " ",
  "Escape",
]);

/** Whether a key press is the person using the keyboard to navigate. */
export function isNavigationKey(
  event: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean },
): boolean {
  if (event.ctrlKey || event.metaKey || event.altKey) return false;
  return NAVIGATION_KEYS.has(event.key);
}

const installed = new WeakMap<Document, { count: number; stop: () => void }>();

/**
 * Starts tracking the input modality of `doc`. Returns a function that stops
 * it. Calls for the same document share one set of listeners.
 */
export function installFocusModality(doc: Document): () => void {
  const existing = installed.get(doc);
  if (existing !== undefined) {
    existing.count += 1;
    return () => release(doc);
  }

  const root = doc.documentElement;
  const set = (modality: InputModality): void => {
    if (root.getAttribute("data-input") !== modality) {
      root.setAttribute("data-input", modality);
    }
  };
  const onKey = (event: KeyboardEvent): void => {
    if (isNavigationKey(event)) set("keyboard");
  };
  const onPointer = (): void => set("pointer");

  // Until the person does something, focus the app moves itself is not shown.
  set("pointer");
  doc.addEventListener("keydown", onKey, true);
  doc.addEventListener("pointerdown", onPointer, true);
  doc.addEventListener("mousedown", onPointer, true);
  doc.addEventListener("touchstart", onPointer, true);

  const stop = (): void => {
    doc.removeEventListener("keydown", onKey, true);
    doc.removeEventListener("pointerdown", onPointer, true);
    doc.removeEventListener("mousedown", onPointer, true);
    doc.removeEventListener("touchstart", onPointer, true);
    root.removeAttribute("data-input");
  };
  installed.set(doc, { count: 1, stop });
  return () => release(doc);
}

function release(doc: Document): void {
  const entry = installed.get(doc);
  if (entry === undefined) return;
  entry.count -= 1;
  if (entry.count > 0) return;
  entry.stop();
  installed.delete(doc);
}

/**
 * Focuses an element for the person, as a screen does with its field on
 * arrival: like other focus the app moves, it shows no focus ring until they
 * navigate with the keyboard.
 */
export function focusWithoutRing(element: HTMLElement | undefined): void {
  if (element === undefined) return;
  const root = element.ownerDocument.documentElement;
  if (root.hasAttribute("data-input")) {
    root.setAttribute("data-input", "pointer");
  }
  // Not in every lib.dom yet. A browser without it ignores the option.
  element.focus({ focusVisible: false } as FocusOptions);
}
