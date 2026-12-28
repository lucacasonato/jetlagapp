import type { Haptics } from "@jetlag/ui";

// The gallery's haptics service: it plays nothing and writes what a component
// asked for to `window.__haptics` ("impact:light", "notify:success",
// "selection"), so the interaction tests can check the calls.

declare global {
  var __haptics: string[] | undefined;
}

function record(entry: string): void {
  (globalThis.__haptics ??= []).push(entry);
}

export const recordingHaptics: Haptics = {
  impact: (style) => record(`impact:${style}`),
  notify: (kind) => record(`notify:${kind}`),
  selection: () => record("selection"),
};
