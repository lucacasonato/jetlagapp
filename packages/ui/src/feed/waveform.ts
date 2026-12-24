// The waveform of a voice message (04 §5.6 `VoiceMessage`). The server sends
// about 100 peaks from 0 to 255 once the file is processed (SRV-07b); before
// that there is none, and the bars are flat. The waveform is decoration: the
// slider and the buttons carry the meaning.

/** The smallest bar, as a fraction of the height, so silence is still seen. */
export const MIN_BAR = 0.08;
export const PEAK_MAX = 255;

/**
 * Fits `peaks` to `count` bars. Each bar is the loudest peak under it, so a
 * short loud sound is not averaged away. No peaks gives flat bars.
 */
export function barHeights(
  peaks: readonly number[] | null,
  count: number,
): number[] {
  if (count <= 0) return [];
  if (peaks === null || peaks.length === 0) {
    return Array.from({ length: count }, () => MIN_BAR);
  }
  return Array.from({ length: count }, (_, i) => {
    const from = Math.floor((i * peaks.length) / count);
    const to = Math.max(from + 1, Math.floor(((i + 1) * peaks.length) / count));
    let peak = 0;
    for (let j = from; j < to && j < peaks.length; j++) {
      peak = Math.max(peak, peaks[j] ?? 0);
    }
    return Math.max(MIN_BAR, Math.min(1, peak / PEAK_MAX));
  });
}

/** How far through the message the playhead is, 0 to 1. */
export function progress(
  position: Temporal.Duration,
  total: Temporal.Duration,
): number {
  const whole = total.total("milliseconds");
  if (whole <= 0) return 0;
  return Math.min(1, Math.max(0, position.total("milliseconds") / whole));
}

/** The position a fraction of the way through. Whole milliseconds. */
export function positionAt(
  fraction: number,
  total: Temporal.Duration,
): Temporal.Duration {
  const clamped = Math.min(1, Math.max(0, fraction));
  return Temporal.Duration.from({
    milliseconds: Math.round(total.total("milliseconds") * clamped),
  });
}

/** How many of `count` bars the playhead has passed. */
export function playedBars(
  position: Temporal.Duration,
  total: Temporal.Duration,
  count: number,
): number {
  return Math.round(progress(position, total) * count);
}

export const RATES = [1, 1.5, 2] as const;
export type Rate = (typeof RATES)[number];

/** The next speed in the cycle 1×, 1.5×, 2×. */
export function nextRate(rate: Rate): Rate {
  return RATES[(RATES.indexOf(rate) + 1) % RATES.length]!;
}
