// Game-size table (01 §0.2). These are authoritative constants.
// Durations are built at import time, so Temporal must exist first
// (see `loadTemporal` in @jetlag/time).
import { hours, minutes } from "@jetlag/time";
import {
  type BySize,
  type DurationBySize,
  ft,
  km,
  m,
  mi,
  type PairedLength,
  type PairedLengthBySize,
} from "./units.ts";

/** Hiding period. Not part of hiding time (V2-3). */
export const HIDING_PERIOD: DurationBySize = {
  S: minutes(30),
  M: minutes(60),
  L: minutes(180),
};

/** Hiding zone radius. 1/4 mi is 500 m in a metric room, not 402 m. */
export const HIDING_ZONE_RADIUS: PairedLengthBySize = {
  S: { imperial: mi(0.25), metric: m(500) },
  M: { imperial: mi(0.25), metric: m(500) },
  L: { imperial: mi(0.5), metric: km(1) },
};

export const STANDARD_QUESTION_DEADLINE: DurationBySize = {
  S: minutes(5),
  M: minutes(5),
  L: minutes(5),
};

export const PHOTO_QUESTION_DEADLINE: DurationBySize = {
  S: minutes(10),
  M: minutes(10),
  L: minutes(20),
};

export const MOVE_WINDOW: DurationBySize = {
  S: minutes(10),
  M: minutes(20),
  L: minutes(60),
};

/** Number of question categories (S has no tentacle). */
export const QUESTION_CATEGORY_COUNT: BySize<number> = { S: 5, M: 6, L: 6 };

/** Longest between-run planning phase. */
export const BETWEEN_RUN_PLANNING_MAX = minutes(10);

/** Hand limit before powerups change it. */
export const BASE_HAND_LIMIT = 6;

/** Hiding spot max distance from a marked path or road. */
export const HIDING_SPOT_MAX_PATH_DISTANCE: PairedLength = {
  imperial: ft(10),
  metric: m(3),
};

/**
 * Seekers must be this close to the hider and have spotted them.
 * Only "5 feet" is printed. The metric member is a placeholder until the
 * printed materials are checked (Q-CAT-1).
 */
export const FOUND_DISTANCE: PairedLength = {
  imperial: ft(5),
  metric: m(1.5),
};

/** Recommended minimum rest period between game days. */
export const RECOMMENDED_REST_PERIOD = hours(10);
