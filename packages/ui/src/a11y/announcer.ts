import { getContext, setContext } from "svelte";
import type { TextContent } from "../msg.ts";

// The announcer posts messages to a polite or an assertive live region
// (04 §4.3). Threshold announcements ("2 minutes left") are posted once each:
// pass the same `once` key and only the first call speaks.

export type Politeness = "polite" | "assertive";

export interface AnnounceOptions {
  readonly politeness?: Politeness;
  /** Posts the message only if this key has not been posted before. */
  readonly once?: string;
}

export interface AnnouncementItem {
  readonly id: number;
  readonly text: string;
}

export interface Announcer {
  /** Returns whether the message was posted. */
  announce(content: TextContent, options?: AnnounceOptions): boolean;
  /** Forgets one `once` key, or all of them. */
  reset(key?: string): void;
  /** The last messages of a region, oldest first. */
  items(politeness: Politeness): readonly AnnouncementItem[];
  /** Calls `listener` after every change. Returns the unsubscribe function. */
  subscribe(listener: () => void): () => void;
}

export interface AnnouncerOptions {
  /** Turns a text prop into the string to speak. */
  readonly resolve: (content: TextContent) => string;
  /**
   * Called for every posted message. The native shells forward it to the
   * platform announcement API (`UIAccessibility.post`, `announceForAccessibility`).
   */
  readonly onAnnounce?: (text: string, politeness: Politeness) => void;
  /** How many messages a region keeps. Default 4. */
  readonly keep?: number;
}

export function createAnnouncer(options: AnnouncerOptions): Announcer {
  const keep = options.keep ?? 4;
  const fired = new Set<string>();
  const regions: Record<Politeness, AnnouncementItem[]> = {
    polite: [],
    assertive: [],
  };
  const listeners = new Set<() => void>();
  let nextId = 1;

  return {
    announce(content, { politeness = "polite", once } = {}) {
      if (once !== undefined) {
        if (fired.has(once)) return false;
        fired.add(once);
      }
      const text = options.resolve(content);
      if (text === "") return false;
      // A new entry for every message, so the same text posted twice is
      // announced twice: screen readers speak added nodes.
      const region = regions[politeness];
      regions[politeness] = [...region, { id: nextId++, text }].slice(-keep);
      options.onAnnounce?.(text, politeness);
      for (const listener of listeners) listener();
      return true;
    },
    reset(key) {
      if (key === undefined) fired.clear();
      else fired.delete(key);
    },
    items: (politeness) => regions[politeness],
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

const KEY = Symbol("jetlag.announcer");

export function setAnnouncer(value: Announcer): void {
  setContext(KEY, value);
}

export function getAnnouncer(): Announcer {
  const value = getContext<Announcer | undefined>(KEY);
  if (value === undefined) {
    throw new Error("No announcer: wrap the component in an Announcer.");
  }
  return value;
}
