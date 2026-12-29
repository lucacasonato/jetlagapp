// Where to go after sign-in (03 §1.4): an unauthenticated deep link is kept in
// short-lived session storage, never in a cookie, and used once.

const KEY = "jl.returnTo";
/** How long a saved route stays valid. */
export const RETURN_TTL = Temporal.Duration.from({ minutes: 10 });

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** A path on this origin that is worth returning to. */
export function isReturnable(path: string): boolean {
  if (!path.startsWith("/") || path.startsWith("//") || path.includes("\\")) {
    return false;
  }
  const pathname = path.split(/[?#]/)[0]!;
  return pathname !== "/welcome" && !pathname.startsWith("/auth/") &&
    pathname !== "/sign-in" && !pathname.startsWith("/sign-in/");
}

export function saveReturn(
  path: string,
  now: Temporal.Instant,
  store: Store | undefined,
): void {
  if (!isReturnable(path)) return;
  try {
    store?.setItem(KEY, JSON.stringify({ path, at: now.toString() }));
  } catch {
    // Blocked storage: the user lands on the home screen after sign-in.
  }
}

/** Drops a saved path: it was meant for the person who left. */
export function forgetReturn(store: Store | undefined): void {
  try {
    store?.removeItem(KEY);
  } catch {
    // Nothing was stored.
  }
}

/** The saved path if it is still fresh. It is removed either way. */
export function takeReturn(
  now: Temporal.Instant,
  store: Store | undefined,
): string | undefined {
  return read(now, store, true);
}

/** The saved path if it is still fresh, and left in place. */
export function peekReturn(
  now: Temporal.Instant,
  store: Store | undefined,
): string | undefined {
  return read(now, store, false);
}

function read(
  now: Temporal.Instant,
  store: Store | undefined,
  remove: boolean,
): string | undefined {
  try {
    const text = store?.getItem(KEY);
    if (remove) store?.removeItem(KEY);
    if (text === null || text === undefined) return undefined;
    const value: unknown = JSON.parse(text);
    if (typeof value !== "object" || value === null) return undefined;
    const { path, at } = value as { path?: unknown; at?: unknown };
    if (typeof path !== "string" || typeof at !== "string") return undefined;
    const expires = Temporal.Instant.from(at).add(RETURN_TTL);
    if (Temporal.Instant.compare(now, expires) > 0) return undefined;
    return isReturnable(path) ? path : undefined;
  } catch {
    return undefined;
  }
}
