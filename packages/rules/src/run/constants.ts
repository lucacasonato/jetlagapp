// Run lifecycle constants (01 §2.4, §3.3, §3.8). Durations are built at import
// time, so Temporal must exist first (see `loadTemporal` in @jetlag/time).
import { minutes, seconds } from "@jetlag/time";

/** A found claim stands after this much game clock without a dispute (§3.2). */
export const CLAIM_AUTO_CONFIRM = minutes(2);

/**
 * A seeker must be inside the zone and off transit this long before the end
 * game starts (§2.4, Default, Q-RULE-28). It filters GPS jitter.
 */
export const END_GAME_DEBOUNCE = seconds(30);

/**
 * The hider is warned when the anchor's fix is farther than this from the
 * declared station (§3.3, PLAN R14).
 */
export const STATION_WARN_DISTANCE_METERS = 150;

/**
 * The declaration is flagged for the post-run audit when the anchor's fix is
 * farther than this from the station (§3.3, PLAN R14).
 */
export const STATION_AUDIT_DISTANCE_METERS = 300;

/**
 * The hiding-spot pin may be corrected once per run by at most this far
 * (§8.2 CorrectHidingSpot, PLAN R14).
 */
export const HIDING_SPOT_CORRECTION_METERS = 30;

/**
 * Seekers cannot ask until the hider has declared a station, for at most this
 * long after seeking starts (§10 E-1). Game clock.
 */
export const DECLARE_STATION_GRACE = minutes(5);
