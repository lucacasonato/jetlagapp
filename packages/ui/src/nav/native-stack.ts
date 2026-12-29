// The iOS shell's native navigation stack (05 §1.4). While it is on, the
// shell draws the bar (except a root screen's large title), the push and pop
// animations and the back swipe, so a `StackScreen` draws none of them and
// leaves no ghost.

let on = false;

/** Called once at startup, before the first screen mounts. */
export function setNativeStack(value: boolean): void {
  on = value;
}

export function nativeStack(): boolean {
  return on;
}
