// The voice recorder's haptics, one pattern per moment, all in this table so a
// pattern is changed in one place. Each beat is one of the system's built-in
// generators (UIKit's impact styles with an intensity, its notifications and
// its selection tick; the Android shell maps them to its own), played through
// `useHaptics`, so the system's haptics setting applies.
//
// The start and stop patterns are placeholders until they are picked on a
// phone: change the entries, nothing else.

import type { HapticPattern } from "../context/haptics.ts";

/** The moments of a recording that are felt. */
export type VoiceHaptic =
  /** Recording has started under the finger. */
  | "start"
  /** The recording stopped and is handed over to be sent. */
  | "stop"
  /** Slid up far enough: the recording carries on hands free. */
  | "lock"
  /** Slid to the cancel side, or discarded: the recording is thrown away. */
  | "cancel"
  /** A slide passed the halfway mark toward cancel or lock, either way. */
  | "threshold";

/** Gap between the beats of a run of ticks, in milliseconds. */
const TICK_GAP = 90;

export const VOICE_HAPTICS: Readonly<Record<VoiceHaptic, HapticPattern>> = {
  start: [
    { at: 0, impact: "light" },
    { at: TICK_GAP, impact: "light" },
  ],
  stop: [
    { at: 0, impact: "medium" },
    { at: TICK_GAP, impact: "light", intensity: 0.5 },
  ],
  lock: [{ at: 0, impact: "rigid" }],
  cancel: [{ at: 0, notify: "warning" }],
  threshold: [{ at: 0, selection: true }],
};
