// Snapshots of the screens a push left behind (04 §3.5).
//
// The router mounts one screen at a time, so when the top screen is dragged
// away (or animates out) nothing is below it. A ghost is a static copy of the
// screen the user left, taken before the push. `StackHost` shows it below the
// top screen while a back gesture or an animated pop runs, shifted and dimmed
// as the screen below is on iOS. The real screen mounts when the pop is done.
//
// Ghosts are keyed by path. The key is the path the screen going back says it
// returns to (`StackScreen.backTo`).

/** A screen copy and the scroll position its body had. */
export interface Ghost {
  readonly node: HTMLElement;
  readonly scroll: number;
}

/** The most screens kept. A pop only needs the last few. */
const LIMIT = 8;
/** How long a pop waits for the screen it returns to. */
const ARRIVAL_MS = 2000;

const ghosts = new Map<string, Ghost>();

/** The key of a path: the encoded path without query, hash or trailing slash. */
export function ghostKey(path: string): string {
  let pathname: string;
  try {
    pathname = new URL(path, "http://ghost.invalid").pathname;
  } catch {
    pathname = path;
  }
  return pathname.length > 1 && pathname.endsWith("/")
    ? pathname.slice(0, -1)
    : pathname;
}

/** Keeps a ghost for `path`, replacing an older one and dropping the oldest. */
export function storeGhost(path: string, ghost: Ghost): void {
  const key = ghostKey(path);
  ghosts.delete(key);
  ghosts.set(key, ghost);
  while (ghosts.size > LIMIT) {
    const oldest = ghosts.keys().next();
    if (oldest.done === true) break;
    ghosts.delete(oldest.value);
  }
}

/** The ghost of `path`, if one was taken. It stays for the next pop. */
export function findGhost(path: string): Ghost | undefined {
  return ghosts.get(ghostKey(path));
}

/** Forgets every ghost. */
export function clearGhosts(): void {
  ghosts.clear();
}

/**
 * Copies the screen on top of the stack, for a push that leaves it. Call it
 * before the router navigates. Does nothing without a screen on the page.
 */
export function captureGhost(path: string): void {
  if (typeof document === "undefined") return;
  const screens = document.querySelectorAll<HTMLElement>(
    "[data-stack-host] > [data-stack-screen]",
  );
  const top = screens.item(screens.length - 1) as HTMLElement | null;
  if (top === null) return;
  const scroll = top.querySelector<HTMLElement>("[data-stack-body]")
    ?.scrollTop ?? 0;
  storeGhost(path, { node: copyOf(top), scroll });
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
