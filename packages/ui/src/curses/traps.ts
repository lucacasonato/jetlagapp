// What the Time Trap list shows (01 §3.6, 03 §5.8). A trap's station, rule and
// value are public, so both sides see the same list. Plain data: the screen
// works the value out from the hider clock.
import type { TextContent } from "../msg.ts";

/** One placed Time Trap. */
export interface TimeTrapView {
  readonly id: string;
  /** The station's name, as the map has it. */
  readonly station: string;
  /** What it is worth now, or what it was worth when it was triggered. */
  readonly value: Temporal.Duration;
  /** It grows by `step` every `interval` of the hider clock. */
  readonly step: Temporal.Duration;
  readonly interval: Temporal.Duration;
  readonly triggered: boolean;
}

/** What a trigger on its way is doing, by trap. */
export interface TrapStatus {
  /** Traps whose trigger was sent and not yet confirmed. */
  readonly pending: readonly string[];
  /** The words for the last trigger the server refused. */
  readonly refused?: TextContent | undefined;
}
