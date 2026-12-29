// Haptics (05 §1.7): the native shell's feedback generators, given to the
// design system's haptics service and to the outcomes below. On the web the
// app plays none: a phone browser's vibration is not the system's feedback.
import type { JetlagBridge } from "@jetlag/bridge";
import type { OutboxEvent } from "@jetlag/client";
import type { Haptics } from "@jetlag/ui";

const silent: Haptics = { impact() {}, notify() {}, selection() {} };

export function hapticsFor(
  bridge: Pick<JetlagBridge, "capabilities" | "haptics">,
  native: boolean,
): Haptics {
  if (!native || !bridge.capabilities.has("haptics.v1")) return silent;
  return {
    impact: (style, intensity) =>
      intensity === undefined
        ? bridge.haptics.impact(style)
        : bridge.haptics.impact(style, intensity),
    notify: (kind) => bridge.haptics.notify(kind),
    selection: () => bridge.haptics.selection(),
  };
}

/** The intents whose delivery is an outcome the player waits for. */
const FELT = new Set([
  "SendAnswer",
  "CastCurse",
  "ClaimFound",
  "ConfirmFound",
]);

/** Markers nobody waits for: their failures are not worth a buzz. */
const QUIET = new Set(["MarkChannelRead", "MarkVoicePlayed"]);

/**
 * Plays the outcomes of what the player sent: a success when an answer, a
 * curse or "found" is delivered, an error when the server refuses anything.
 * Returns the function that stops it.
 */
export function playOutcomes(
  outbox: { onEvent(listener: (event: OutboxEvent) => void): () => void },
  haptics: Pick<Haptics, "notify">,
): () => void {
  return outbox.onEvent((event) => {
    if (event.kind === "delivered" && FELT.has(event.record.type)) {
      haptics.notify("success");
    } else if (event.kind === "rejected" && !QUIET.has(event.record.type)) {
      haptics.notify("error");
    }
  });
}
