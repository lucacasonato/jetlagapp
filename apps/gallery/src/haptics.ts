import type { Haptics } from "@jetlag/ui";

// The gallery's haptics service: it plays nothing and writes what a component
// asked for to `window.__haptics` ("impact:light", "impact:light@0.5" with an
// intensity, "notify:success", "selection"), so the interaction tests can
// check the calls.

declare global {
  var __haptics: string[] | undefined;
}

function record(entry: string): void {
  (globalThis.__haptics ??= []).push(entry);
}

export const recordingHaptics: Haptics = {
  impact: (style, intensity) =>
    record(
      intensity === undefined
        ? `impact:${style}`
        : `impact:${style}@${intensity}`,
    ),
  notify: (kind) => record(`notify:${kind}`),
  selection: () => record("selection"),
};
