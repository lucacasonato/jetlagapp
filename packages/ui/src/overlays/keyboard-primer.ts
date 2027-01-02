// Opening the keyboard for a field that is not on screen yet (04 §5.2).
// iOS shows the keyboard only for a focus that happens inside the tap that
// asked for it. A search overlay mounts its field a frame later, so the tap
// focuses a hidden field at once ("primes" the keyboard) and the overlay
// moves the focus on to its own field; the keyboard stays up.
//
// The primed field remembers what was tapped, so focus can go back there
// when the overlay closes.

const PRIMER = "data-wp-keyboard-primer";
const owners = new WeakMap<Element, HTMLElement>();
/** The control last pressed to open a layer with a field. */
let opener: HTMLElement | undefined;
/** How long a primed field waits for the overlay before it goes. */
const PRIMER_LIMIT_MS = 1000;

/**
 * Focuses a hidden field now, for a press on `owner` that opens a field in a
 * layer. Only on touch devices: a mouse and a hardware keyboard need nothing.
 */
export function primeKeyboard(owner: HTMLElement): void {
  if (typeof document === "undefined") return;
  // Safari does not focus a button that is clicked, so the opener is kept
  // for the focus to go back to.
  opener = owner;
  if (!matchMedia("(pointer: coarse)").matches) return;
  const input = document.createElement("input");
  input.setAttribute(PRIMER, "");
  input.setAttribute("aria-hidden", "true");
  input.tabIndex = -1;
  // Unseen, in a corner, at the body size (iOS zooms in on smaller text).
  Object.assign(input.style, {
    position: "fixed",
    insetBlockStart: "0",
    insetInlineStart: "0",
    opacity: "0",
    pointerEvents: "none",
    fontSize: "var(--wp-type-body-size)",
  });
  owners.set(input, owner);
  document.body.append(input);
  input.focus({ preventScroll: true });
  setTimeout(() => input.remove(), PRIMER_LIMIT_MS);
}

/**
 * Where focus goes back to when a layer closes: the element that had it, or
 * for a primed field, the control that was pressed.
 */
export function focusOrigin(element: Element | null): HTMLElement | null {
  const pressed = opener;
  opener = undefined;
  // The control pressed: Safari leaves the focus on the body or a focusable
  // ancestor after a click, not on the button.
  if (pressed?.isConnected === true) return pressed;
  const owner = element === null ? undefined : owners.get(element);
  if (owner !== undefined) return owner;
  return element instanceof HTMLElement ? element : null;
}

/** Removes the primed fields once the real field has the focus. */
export function releasePrimers(): void {
  if (typeof document === "undefined") return;
  for (const element of document.querySelectorAll(`[${PRIMER}]`)) {
    element.remove();
  }
}
