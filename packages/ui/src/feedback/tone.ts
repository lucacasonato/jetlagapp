import type { IconName } from "@jetlag/tokens";

/** The tones of feedback components. Each one also has an icon, so meaning never rests on colour. */
export const FEEDBACK_TONES = [
  "neutral",
  "info",
  "success",
  "warning",
  "danger",
] as const;
export type FeedbackTone = (typeof FEEDBACK_TONES)[number];

export function toneIcon(tone: FeedbackTone): IconName | undefined {
  switch (tone) {
    case "neutral":
      return undefined;
    case "info":
      return "ui.info";
    case "success":
      return "ui.success";
    case "warning":
      return "ui.warning";
    case "danger":
      return "ui.error";
  }
}
