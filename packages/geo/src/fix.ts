// Location fixes and the usability rule (02 §4.2.1 "Fix acceptance").
//
// The constants are canonical for the whole plan (01, 03, 04, 05). They are
// fixed, not room settings. Durations are built at import time, so Temporal
// must exist first (see `loadTemporal` in @jetlag/time).

import { m, type MetricLength } from "@jetlag/rules";
import { seconds, zInstant } from "@jetlag/time";
import { z } from "zod";

/** A fix is not usable when it is older than this at the use instant. */
export const FIX_MAX_AGE: Temporal.Duration = seconds(60);

/** A fix is not usable when its horizontal accuracy is worse than this. */
export const FIX_MAX_ACCURACY: MetricLength = m(50);

/** Wire shape of a fix inside an intent (02 §4.2.1 "Hider point H"). */
export const Fix = z.object({
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  /** Horizontal accuracy in metres. */
  accuracyM: z.number().min(0),
  fixAt: zInstant,
});
export type Fix = z.infer<typeof Fix>;

export type FixUnusableReason =
  /** Coordinates or accuracy are not valid numbers. */
  | "invalid"
  /** Older than `FIX_MAX_AGE`. */
  | "stale"
  /** Accuracy worse than `FIX_MAX_ACCURACY`. */
  | "inaccurate";

export type FixUsability =
  | { readonly usable: true }
  | { readonly usable: false; readonly reason: FixUnusableReason };

/**
 * Whether `fix` may be used at `usedAt` (for answers, the Send tap that
 * creates the intent; for an offline-queued answer, the instant it was
 * created). Usable means accuracy ≤ `FIX_MAX_ACCURACY` and `fixAt` at most
 * `FIX_MAX_AGE` before `usedAt`. Both limits are inclusive. A `fixAt` after
 * `usedAt` (clock skew) is not older, so it passes the age rule; the
 * server's receipt-time sanity check is a separate transport rule.
 *
 * When more than one rule fails, the reason is the first of invalid, stale,
 * inaccurate.
 */
export function fixUsability(
  fix: Fix,
  usedAt: Temporal.Instant,
): FixUsability {
  if (
    !Number.isFinite(fix.lat) || !Number.isFinite(fix.lon) ||
    fix.lat < -90 || fix.lat > 90 || !Number.isFinite(fix.accuracyM) ||
    fix.accuracyM < 0
  ) {
    return { usable: false, reason: "invalid" };
  }
  const age = usedAt.since(fix.fixAt);
  if (Temporal.Duration.compare(age, FIX_MAX_AGE) > 0) {
    return { usable: false, reason: "stale" };
  }
  if (fix.accuracyM > FIX_MAX_ACCURACY.value) {
    return { usable: false, reason: "inaccurate" };
  }
  return { usable: true };
}

export function isFixUsable(fix: Fix, usedAt: Temporal.Instant): boolean {
  return fixUsability(fix, usedAt).usable;
}
