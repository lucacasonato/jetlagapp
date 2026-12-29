// The props of the photo redactor on the question page and in the feed
// (V2-17). The controllers build these; the views know nothing else.
import type { RedactMark, RedactTool } from "@jetlag/ui";

/** The editor, open on a photo the hider picked. */
export interface RedactorView {
  /** The picture on this device. */
  readonly src: string;
  readonly marks: readonly RedactMark[];
  readonly tool: RedactTool;
  /** Show the reminder: the first time in this run. */
  readonly reminder: boolean;
  /** The picture is being made or sent. */
  readonly busy: boolean;
}

/** What the redactor reports. */
export interface RedactorActions {
  readonly onTool: (tool: RedactTool) => void;
  readonly onMark: (mark: RedactMark) => void;
  readonly onUndo: () => void;
  readonly onReset: () => void;
  readonly onSend: () => void;
  readonly onCancel: () => void;
  readonly onDismissReminder: () => void;
  /** Photo answers only: send without marks. */
  readonly onSkip?: (() => void) | undefined;
}
