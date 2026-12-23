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
 * Working default for warning the hider when the anchor's fix is this far
 * from the declared station (§3.3). Open question Q-RULE-33.
 */
export const STATION_WARN_DISTANCE_METERS = 150;

/**
 * Seekers cannot ask until the hider has declared a station, for at most this
 * long after seeking starts (§10 E-1). Game clock.
 */
export const DECLARE_STATION_GRACE = minutes(5);
