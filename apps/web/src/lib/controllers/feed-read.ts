// The read marker of the Feed tab, as pure functions the controller uses. A
// message is read once the viewer has had it on screen while the tab was
// open; what a visit shows as "new" is decided from what was unread when the
// visit began, never from what an earlier visit left behind.

/** The newest message at or before an item of the list, for the read marker. */
export function readThrough(
  /** The ids of the list's items, oldest first. */
  ids: readonly string[],
  /** The last item the viewer has seen. */
  viewed: string,
  /** The number of a message of the channel; `undefined` for any other item. */
  numberOf: (id: string) => number | undefined,
): { readonly id: string; readonly n: number } | undefined {
  for (let at = ids.lastIndexOf(viewed); at >= 0; at--) {
    const id = ids[at]!;
    const n = numberOf(id);
    if (n !== undefined) return { id, n };
  }
  return undefined;
}

/** What the viewer has read in a channel: the server's marker or this device's. */
export function effectiveRead(
  server: number,
  seen: { readonly n: number } | undefined,
): number {
  return Math.max(server, seen?.n ?? 0);
}

/**
 * Whether a message came after the read marker the visit began with. A
 * message the state has no number for (not folded yet) counts as unread.
 */
export function unreadAtVisit(
  n: number | undefined,
  readAtVisit: number | undefined,
): boolean {
  return n === undefined || n > (readAtVisit ?? 0);
}
