// The timing of the run-end celebration (04 §2.8): the title card slams, the
// breakdown rows cut in one by one, and the total counts up. Pure functions,
// so the order and the delays are tested without a browser.

import { balance } from "@jetlag/time";

/** The slam of the title card, from `motion.banner.slam`. */
export const SLAM_MS = 160;
/** One row after the other, at most this far apart. */
export const ROW_STEP_MS = 140;
/** The rows together never take longer than this. */
const ROWS_MAX_MS = 1200;
/** The count-up of a total (`motion.countUp`): 600 to 900 ms. */
export const COUNT_UP_MIN_MS = 600;
export const COUNT_UP_MAX_MS = 900;
/** A total of this length takes the longest count-up. */
const LONG_TOTAL_SECONDS = 4 * 3600;

/** How long the count-up of a total takes: longer totals take longer. */
export function countUpMs(total: Temporal.Duration): number {
  const seconds = Math.max(0, total.total({ unit: "seconds" }));
  const share = Math.min(1, seconds / LONG_TOTAL_SECONDS);
  return Math.round(
    COUNT_UP_MIN_MS + (COUNT_UP_MAX_MS - COUNT_UP_MIN_MS) * share,
  );
}

/** Ease out: fast at first, slow at the end. */
export const easeOut = (t: number): number => 1 - (1 - t) * (1 - t);

/** The digits at `progress` (0 to 1) of the way to `total`, in whole seconds. */
export function countUpValue(
  total: Temporal.Duration,
  progress: number,
): Temporal.Duration {
  const seconds = Math.floor(
    total.total({ unit: "seconds" }) * Math.min(1, Math.max(0, progress)),
  );
  return balance(Temporal.Duration.from({ seconds }));
}

export interface CelebrationPlan {
  /** When each row cuts in, from the start. */
  readonly rowDelays: readonly number[];
  /** When the total starts to count. */
  readonly countStartMs: number;
  /** When it is all done. */
  readonly doneMs: number;
}

/**
 * The plan for `rows` rows: the title card slams first, then each row, then
 * the total counts up. With reduced motion everything is there at once.
 */
export function celebrationPlan(
  rows: number,
  total: Temporal.Duration,
  reduced: boolean,
): CelebrationPlan {
  if (reduced) {
    return {
      rowDelays: Array.from({ length: rows }, () => 0),
      countStartMs: 0,
      doneMs: 0,
    };
  }
  const step = Math.min(ROW_STEP_MS, ROWS_MAX_MS / (rows + 1));
  const rowDelays = Array.from(
    { length: rows },
    (_, i) => Math.round(SLAM_MS + (i + 1) * step),
  );
  const countStartMs = Math.round(SLAM_MS + (rows + 1) * step);
  return { rowDelays, countStartMs, doneMs: countStartMs + countUpMs(total) };
}
