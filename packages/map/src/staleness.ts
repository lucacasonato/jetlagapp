// Display tiers of a player's position (02 §6.3, 04 §5.7). They only change how
// a marker looks. Whether a fix may feed a computed answer is decided by
// `FIX_MAX_AGE` and `FIX_MAX_ACCURACY` in `@jetlag/geo`, not here.
//
// The plan has three tiers (live, stale, lost). This has four: the first
// part of the plan's stale range (30 s to 1 min) is `aging`, which keeps the
// solid marker and adds the age. `stale` is the plan's stale look from 1 min.

export const STALENESS_TIERS = ["fresh", "aging", "stale", "lost"] as const;
export type StalenessTier = (typeof STALENESS_TIERS)[number];

export interface StalenessThresholds {
  /** Older than this the marker shows its age. Default 30 s. */
  readonly agingAfter: Temporal.Duration;
  /** Older than this the marker is faded with a dashed ring. Default 1 min. */
  readonly staleAfter: Temporal.Duration;
  /** Older than this only the last known place is shown. Default 3 min. */
  readonly lostAfter: Temporal.Duration;
}

export function defaultThresholds(): StalenessThresholds {
  return {
    agingAfter: Temporal.Duration.from({ seconds: 30 }),
    staleAfter: Temporal.Duration.from({ minutes: 1 }),
    lostAfter: Temporal.Duration.from({ minutes: 3 }),
  };
}

/** Age of a fix, never negative (a fix from a clock slightly ahead is fresh). */
export function fixAge(
  fixAt: Temporal.Instant,
  now: Temporal.Instant,
): Temporal.Duration {
  const age = fixAt.until(now, { largestUnit: "second" });
  return age.sign < 0 ? Temporal.Duration.from({ seconds: 0 }) : age;
}

export function stalenessTier(
  fixAt: Temporal.Instant,
  now: Temporal.Instant,
  thresholds: StalenessThresholds = defaultThresholds(),
): StalenessTier {
  const age = fixAge(fixAt, now);
  const over = (limit: Temporal.Duration): boolean =>
    Temporal.Duration.compare(age, limit) > 0;
  if (over(thresholds.lostAfter)) return "lost";
  if (over(thresholds.staleAfter)) return "stale";
  if (over(thresholds.agingAfter)) return "aging";
  return "fresh";
}

/** Whole minutes of age, rounded down, for the age chip ("1 min"). At least 1. */
export function ageMinutes(
  fixAt: Temporal.Instant,
  now: Temporal.Instant,
): number {
  const minutes = Math.floor(fixAge(fixAt, now).total({ unit: "second" }) / 60);
  return Math.max(1, minutes);
}

/**
 * Marker opacity per tier. The stale look (04 §5.7: 40% fill, dashed ring) and
 * the lost look (hollow, grey) are drawn into their images, so only the
 * aging marker is faded as a whole.
 */
export const TIER_OPACITY: Readonly<Record<StalenessTier, number>> = {
  fresh: 1,
  aging: 0.85,
  stale: 1,
  lost: 1,
};
