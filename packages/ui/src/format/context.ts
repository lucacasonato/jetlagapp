import { getMessagesContext } from "../context/messages.ts";
import {
  formatBytes,
  formatCount,
  formatDay,
  formatDistance,
  formatDuration,
  formatInstant,
  formatRelativeTime,
  formatZoned,
} from "./formatters.ts";

type Rest<F> = F extends (c: never, ...rest: infer R) => infer T
  ? (...rest: R) => T
  : never;

export interface Formatters {
  readonly duration: Rest<typeof formatDuration>;
  readonly instant: Rest<typeof formatInstant>;
  readonly zoned: Rest<typeof formatZoned>;
  readonly day: Rest<typeof formatDay>;
  readonly distance: Rest<typeof formatDistance>;
  readonly relativeTime: Rest<typeof formatRelativeTime>;
  readonly count: Rest<typeof formatCount>;
  readonly bytes: Rest<typeof formatBytes>;
}

/**
 * Formatters bound to the current locale, unit system and time zone. Call
 * during component initialisation: it reads the messages context. The
 * functions read the context when called, so they follow later changes.
 */
export function getFormatters(): Formatters {
  const messages = getMessagesContext();
  return {
    duration: (...a) => formatDuration(messages.formatContext, ...a),
    instant: (...a) => formatInstant(messages.formatContext, ...a),
    zoned: (...a) => formatZoned(messages.formatContext, ...a),
    day: (...a) => formatDay(messages.formatContext, ...a),
    distance: (...a) => formatDistance(messages.formatContext, ...a),
    relativeTime: (...a) => formatRelativeTime(messages.formatContext, ...a),
    count: (...a) => formatCount(messages.formatContext, ...a),
    bytes: (...a) => formatBytes(messages.formatContext, ...a),
  };
}
