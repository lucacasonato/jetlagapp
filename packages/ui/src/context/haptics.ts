import { getContext, setContext } from "svelte";

// The haptics service components play feedback through. The app gives it the
// native shell's generators (`bridge.haptics`); without a provider, and on the
// web, it does nothing. Use it for meaningful moments only: a selection that
// changes, a hold or swipe that completes, an outcome (sent, failed, found).

export type HapticImpact = "light" | "medium" | "heavy" | "soft" | "rigid";
export type HapticNotice = "success" | "warning" | "error";

export interface Haptics {
  impact(style: HapticImpact): void;
  notify(kind: HapticNotice): void;
  selection(): void;
}

const KEY = Symbol("jetlag.haptics");

/** Plays nothing. What components get outside a provider. */
export const silentHaptics: Haptics = {
  impact() {},
  notify() {},
  selection() {},
};

export function setHapticsContext(value: Haptics): void {
  setContext(KEY, value);
}

/**
 * The haptics service, or the silent one. Read it while the component
 * initialises, then call it from event handlers. A call never throws.
 */
export function useHaptics(): Haptics {
  const value = getContext<Haptics | undefined>(KEY) ?? silentHaptics;
  const safe = (run: () => void) => {
    try {
      run();
    } catch {
      // Feedback is best effort.
    }
  };
  return {
    impact: (style) => safe(() => value.impact(style)),
    notify: (kind) => safe(() => value.notify(kind)),
    selection: () => safe(() => value.selection()),
  };
}
