import { getContext, setContext } from "svelte";

// The haptics service components play feedback through. The app gives it the
// native shell's generators (`bridge.haptics`); without a provider, and on the
// web, it does nothing. Use it for meaningful moments only: a selection that
// changes, a hold or swipe that completes, an outcome (sent, failed, found).

export type HapticImpact = "light" | "medium" | "heavy" | "soft" | "rigid";
export type HapticNotice = "success" | "warning" | "error";

export interface Haptics {
  /** `intensity` scales the impact, 0 to 1. Without it, the style's own. */
  impact(style: HapticImpact, intensity?: number): void;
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
    impact: (style, intensity) =>
      safe(() =>
        intensity === undefined
          ? value.impact(style)
          : value.impact(style, intensity)
      ),
    notify: (kind) => safe(() => value.notify(kind)),
    selection: () => safe(() => value.selection()),
  };
}

/**
 * One beat of a haptic pattern: a built-in generator (an impact with an
 * optional intensity, a notification or a selection tick), played `at`
 * milliseconds after the pattern starts.
 */
export type HapticStep =
  & { readonly at: number }
  & (
    | { readonly impact: HapticImpact; readonly intensity?: number }
    | { readonly notify: HapticNotice }
    | { readonly selection: true }
  );

/** Beats in time order. A single built-in is a pattern of one step at 0. */
export type HapticPattern = readonly HapticStep[];

/** Runs `run` after `ms` and returns the function that calls it off. */
export type HapticSchedule = (run: () => void, ms: number) => () => void;

const timeout: HapticSchedule = (run, ms) => {
  const id = setTimeout(run, ms);
  return () => clearTimeout(id);
};

/**
 * Plays `pattern` through `haptics`: the beats at 0 now, the rest on timers.
 * Returns the function that drops the beats not played yet.
 */
export function playPattern(
  haptics: Haptics,
  pattern: HapticPattern,
  schedule: HapticSchedule = timeout,
): () => void {
  const play = (step: HapticStep): void => {
    if ("impact" in step) {
      if (step.intensity === undefined) haptics.impact(step.impact);
      else haptics.impact(step.impact, step.intensity);
    } else if ("notify" in step) haptics.notify(step.notify);
    else haptics.selection();
  };
  const pending: (() => void)[] = [];
  for (const step of pattern) {
    if (step.at <= 0) play(step);
    else pending.push(schedule(() => play(step), step.at));
  }
  return () => {
    for (const drop of pending) drop();
  };
}
