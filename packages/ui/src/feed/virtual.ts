// Windowing for the feed list (04 §5.6 `FeedList`: virtualised). A feed has
// items of any height, so the list measures the ones it has drawn, guesses
// the rest and renders only what is near the viewport. Pure, so the maths is
// tested without a page.

export interface WindowInput {
  /** Item ids, oldest first. */
  readonly keys: readonly string[];
  /** Heights measured so far, in CSS pixels. */
  readonly heights: ReadonlyMap<string, number>;
  /** Used for an item that has not been measured. */
  readonly estimate: number;
  readonly scrollTop: number;
  readonly viewport: number;
  /** Pixels drawn beyond the viewport on both sides. */
  readonly overscan: number;
}

export interface WindowResult {
  /** The first drawn index, and one past the last. */
  readonly start: number;
  readonly end: number;
  /** Space standing in for the items before and after the window. */
  readonly before: number;
  readonly after: number;
  /** The height of the whole list. */
  readonly total: number;
}

export function visibleWindow(input: WindowInput): WindowResult {
  const { keys, heights, estimate, scrollTop, viewport, overscan } = input;
  const from = scrollTop - overscan;
  const to = scrollTop + viewport + overscan;
  let top = 0;
  let start = -1;
  let end = keys.length;
  let before = 0;
  let after = 0;
  for (let i = 0; i < keys.length; i++) {
    const height = heights.get(keys[i]!) ?? estimate;
    const bottom = top + height;
    if (start === -1) {
      if (bottom > from) {
        start = i;
        before = top;
      }
    } else if (top >= to) {
      end = i;
      after = 0;
      for (let j = i; j < keys.length; j++) {
        after += heights.get(keys[j]!) ?? estimate;
      }
      return {
        start,
        end,
        before,
        after,
        total: top + after,
      };
    }
    top = bottom;
  }
  if (start === -1) {
    // Scrolled past the end: draw the last item so the list is not empty.
    start = Math.max(0, keys.length - 1);
    before = keys.length === 0
      ? 0
      : top - (heights.get(keys[keys.length - 1]!) ?? estimate);
  }
  return { start, end, before, after, total: top };
}

/**
 * How many items were added at the front: the position of the old first
 * item in the new list. `0` when the front did not change, `-1` when the
 * lists do not line up (a different channel).
 */
export function prependedCount(
  previous: readonly string[],
  next: readonly string[],
): number {
  if (previous.length === 0) return 0;
  return next.indexOf(previous[0]!);
}

/** The height of the items at the front of `keys`, measured or estimated. */
export function heightOf(
  keys: readonly string[],
  count: number,
  heights: ReadonlyMap<string, number>,
  estimate: number,
): number {
  let sum = 0;
  for (let i = 0; i < count && i < keys.length; i++) {
    sum += heights.get(keys[i]!) ?? estimate;
  }
  return sum;
}

/** Within this many pixels of the end counts as "at the latest". */
export const STICK_DISTANCE = 32;

export function atBottom(
  scrollTop: number,
  viewport: number,
  total: number,
): boolean {
  return total - (scrollTop + viewport) <= STICK_DISTANCE;
}

/** Where the "new messages" line opens: this share of the list from the top. */
export const UNREAD_LINE_SHARE = 0.25;

/**
 * The scroll position that opens the list on the "new messages" line. The
 * line sits a quarter of the way down with the first unread message right
 * below it. When everything from the line to the end fits in the viewport the
 * list opens at the bottom instead, as the whole of it is in view.
 */
export function openingScroll(input: {
  /** The top of the line's slot, from the top of the list. */
  readonly top: number;
  readonly scrollHeight: number;
  readonly viewport: number;
}): number {
  const { top, scrollHeight, viewport } = input;
  const last = Math.max(0, scrollHeight - viewport);
  if (scrollHeight - top <= viewport) return last;
  return Math.min(last, Math.max(0, top - viewport * UNREAD_LINE_SHARE));
}
