// Location staleness and the C -> A downgrade (01 §8.1, §8.6).
//
// A fix is fresh for a use when it is at most `FIX_MAX_AGE` old at the use
// instant and accurate to `FIX_MAX_ACCURACY_METERS`. The use instant differs
// per use. Without a fresh fix a computed check falls back to asserted by the
// actor, with a flag everyone to the intent can see, except where the rule
// says no fallback. The flag never carries the numbers the computation needed.
//
// Fixes that arrive late complete tracks. They never re-evaluate a decision
// that was already made at receipt.
import { isFixUsable } from "../questions/rules.ts";
import type { GeoFix } from "../questions/state.ts";

export type FixUse =
  | "computed_answer"
  | "ask_location"
  | "thermometer_pin"
  | "curse_seeker_condition"
  | "curse_hider_condition"
  | "next_question_constraint"
  | "end_game_detection"
  | "classifier";

/** The instant a fix's age is measured against. */
export type UseInstant =
  | "send_tap"
  | "ask_tap"
  | "pin_tap"
  | "cast_receipt"
  | "fix_received"
  | "track_around_use";

/** What happens without a fresh fix. */
export type WhenStale =
  /** The hider picks the answer; the seekers see a badge. */
  | "asserted_fallback"
  /** The seeker drops a pin by hand; it is flagged seeker-asserted. */
  | "manual_pin"
  /** That seeker's part of the condition is asserted; both sides see the flag. */
  | "asserted_seeker_part"
  /** The cast is rejected. The hider's own location never falls back. */
  | "reject"
  /** The server detects nothing; the hider may declare. */
  | "no_auto_detection"
  /** The classifier result is overridden by the side whose fact it is. */
  | "override";

export interface FixRule {
  useInstant: UseInstant;
  whenStale: WhenStale;
  /** Shown to every party to the intent. `null` when there is none. */
  flag: string | null;
  /** The rejection code when `whenStale` is `reject`. */
  rejection: string | null;
}

/** The table of §8.6, for the client and the tests. */
export const FIX_RULES: Readonly<Record<FixUse, FixRule>> = {
  computed_answer: {
    useInstant: "send_tap",
    whenStale: "asserted_fallback",
    flag: "asserted_location_unavailable",
    rejection: null,
  },
  ask_location: {
    useInstant: "ask_tap",
    whenStale: "manual_pin",
    flag: "manual_pin",
    rejection: null,
  },
  thermometer_pin: {
    useInstant: "pin_tap",
    whenStale: "manual_pin",
    flag: "manual_pin",
    rejection: null,
  },
  curse_seeker_condition: {
    useInstant: "cast_receipt",
    whenStale: "asserted_seeker_part",
    flag: "asserted_inputs_stale",
    rejection: null,
  },
  curse_hider_condition: {
    useInstant: "cast_receipt",
    whenStale: "reject",
    flag: null,
    rejection: "error.hider_location_required",
  },
  next_question_constraint: {
    useInstant: "ask_tap",
    whenStale: "manual_pin",
    flag: "manual_pin",
    rejection: null,
  },
  end_game_detection: {
    useInstant: "fix_received",
    whenStale: "no_auto_detection",
    flag: null,
    rejection: null,
  },
  classifier: {
    useInstant: "track_around_use",
    whenStale: "override",
    flag: "classifier_overridden",
    rejection: null,
  },
};

export type FixVerdict =
  | { level: "computed" }
  | {
    level: "asserted";
    how: Exclude<WhenStale, "reject">;
    flag: string | null;
  }
  | { level: "rejected"; code: string };

/** Fresh at `usedAt`: the one rule behind every row of the table. */
export function isFresh(fix: GeoFix | null, usedAt: Temporal.Instant): boolean {
  return fix !== null && isFixUsable(fix, usedAt);
}

/**
 * The verdict for a use. `usedAt` is the instant the table names for it: the
 * tap on the device (skew-corrected) or the receipt, not the time the server
 * happens to be looking.
 */
export function judgeFix(
  use: FixUse,
  fix: GeoFix | null,
  usedAt: Temporal.Instant,
): FixVerdict {
  if (isFresh(fix, usedAt)) return { level: "computed" };
  const rule = FIX_RULES[use];
  if (rule.whenStale === "reject") {
    return { level: "rejected", code: rule.rejection! };
  }
  return { level: "asserted", how: rule.whenStale, flag: rule.flag };
}
