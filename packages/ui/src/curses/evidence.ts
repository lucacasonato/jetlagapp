// View types of EvidenceCapture (04 §5.6): what the hider or the seekers have
// attached for a curse cost or a clear condition, and where each piece is on
// its way to the server.

import type { IconName } from "@jetlag/tokens";
import type { TextContent } from "../msg.ts";

export type EvidenceUploadState =
  | "capturing"
  | "uploading"
  | "queued"
  | "submitted"
  | "failed";

export interface EvidenceItem {
  readonly id: string;
  readonly kind: "photo" | "video";
  /** A thumbnail made on the device. Metadata is stripped before upload (D6). */
  readonly src?: string | undefined;
  readonly alt: TextContent;
  readonly upload: EvidenceUploadState;
  /** 0 to 1 while `uploading`. */
  readonly progress?: number | undefined;
}

/** The whole component's state, from its pieces. */
export type EvidenceState =
  | "empty"
  | "capturing"
  | "uploading"
  | "queued"
  | "submitted"
  | "failed";

/** Worst first: a failure outranks an upload, which outranks a queue. */
export function evidenceState(items: readonly EvidenceItem[]): EvidenceState {
  if (items.length === 0) return "empty";
  const has = (state: EvidenceUploadState) =>
    items.some((item) => item.upload === state);
  if (has("failed")) return "failed";
  if (has("capturing")) return "capturing";
  if (has("uploading")) return "uploading";
  if (has("queued")) return "queued";
  return "submitted";
}

export const UPLOAD_ICONS: Readonly<Record<EvidenceUploadState, IconName>> = {
  capturing: "category.photo",
  uploading: "sync.syncing",
  queued: "sync.cloudOff",
  submitted: "ui.success",
  failed: "ui.warning",
};

export const UPLOAD_KEYS: Readonly<Record<EvidenceUploadState, string>> = {
  capturing: "game.evidence.state.capturing",
  uploading: "game.evidence.state.uploading",
  queued: "game.evidence.state.queued",
  submitted: "game.evidence.state.submitted",
  failed: "game.evidence.state.failed",
};

/** What the people who pick media can use. */
export type EvidenceSource = "camera" | "video" | "library";
