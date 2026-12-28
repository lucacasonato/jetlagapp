// A photo being redacted before it is sent: the hider's file, which never
// leaves the device as it is, and the marks drawn on it. The question page
// and the feed each hold one while the editor is open and burn the marks in
// with `preparePhoto`. Plain state: the owning controller recomputes its
// snapshot after each change.
import type { RedactMark, RedactTool } from "@jetlag/ui";
import type { RedactorView } from "../../views/redact.ts";

/** Whether the reminder was shown in a run. Storage is the caller's. */
export interface RedactReminder {
  seen(run: string): boolean;
  markSeen(run: string): void;
}

/** A change in the redactor, as the view reports it. */
export type RedactChange =
  | { readonly kind: "tool"; readonly tool: RedactTool }
  | { readonly kind: "mark"; readonly mark: RedactMark }
  | { readonly kind: "undo" }
  | { readonly kind: "reset" }
  | { readonly kind: "dismiss" };

/** A reminder that remembers nothing, for tests and for no storage. */
export function memoryReminder(): RedactReminder {
  const seen = new Set<string>();
  return {
    seen: (run) => seen.has(run),
    markSeen: (run) => void seen.add(run),
  };
}

export class RedactDraft {
  readonly file: Blob;
  /** The picture on this device, for the editor to show. */
  readonly src: string;
  marks: readonly RedactMark[] = [];
  tool: RedactTool = "pixelate";
  reminder: boolean;
  busy = false;

  constructor(file: Blob, src: string, reminder: boolean) {
    this.file = file;
    this.src = src;
    this.reminder = reminder;
  }

  /**
   * Opens a draft and decides the reminder: it shows the first time the
   * editor opens in a run.
   */
  static open(
    file: Blob,
    reminder: RedactReminder,
    run: string | undefined,
    url: (file: Blob) => string = (f) => URL.createObjectURL(f),
  ): RedactDraft {
    const show = run !== undefined && !reminder.seen(run);
    if (show) reminder.markSeen(run);
    return new RedactDraft(file, url(file), show);
  }

  apply(change: RedactChange): void {
    switch (change.kind) {
      case "tool":
        this.tool = change.tool;
        break;
      case "mark":
        this.add(change.mark);
        break;
      case "undo":
        this.undo();
        break;
      case "reset":
        this.reset();
        break;
      case "dismiss":
        this.reminder = false;
        break;
    }
  }

  add(mark: RedactMark): void {
    this.marks = [...this.marks, mark];
  }

  undo(): void {
    this.marks = this.marks.slice(0, -1);
  }

  reset(): void {
    this.marks = [];
  }

  view(busy = false): RedactorView {
    return {
      src: this.src,
      marks: this.marks,
      tool: this.tool,
      reminder: this.reminder,
      busy: busy || this.busy,
    };
  }

  release(revoke: (url: string) => void = (u) => URL.revokeObjectURL(u)): void {
    revoke(this.src);
  }
}
