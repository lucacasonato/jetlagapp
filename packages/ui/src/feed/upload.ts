import type { IconName } from "@jetlag/tokens";
import type { UploadInfo, UploadState } from "./feed.ts";

// How an upload reads (04 §5.6 `ResumableUploadProgress`, 03 §9.6). The
// upload runs in the shell or the service worker and resumes where it
// stopped; this only draws what it reports.

/** Whole percent, or `undefined` when the size is not known yet. */
export function percent(upload: UploadInfo): number | undefined {
  const { sentBytes, totalBytes } = upload;
  if (sentBytes === undefined || totalBytes === undefined || totalBytes <= 0) {
    return undefined;
  }
  return Math.min(100, Math.max(0, Math.floor((sentBytes / totalBytes) * 100)));
}

export const UPLOAD_KEYS: Readonly<Record<UploadState, string>> = {
  waiting: "feed.upload.waiting",
  uploading: "feed.upload.uploading",
  paused: "feed.upload.paused",
  failed: "feed.upload.failed",
  processing: "feed.upload.processing",
  ready: "feed.upload.ready",
};

/**
 * What a file's state says. A file that waits because the device is offline
 * says that it goes out when the connection is back; one that waits its turn
 * says it waits to send.
 */
export const uploadKey = (upload: UploadInfo): string =>
  upload.state === "waiting" && upload.offline === true
    ? "feed.upload.waitingOffline"
    : UPLOAD_KEYS[upload.state];

// A clock, as a message waiting in a chat has: a crossed-out cloud reads as
// an error, and nothing is wrong with a file that waits.
export const UPLOAD_ICONS: Readonly<Record<UploadState, IconName | undefined>> =
  {
    waiting: "time.clock",
    uploading: undefined,
    paused: "time.pause",
    failed: "ui.error",
    processing: undefined,
    ready: "ui.check",
  };

/** Whether the upload is still going, so its bubble is not final. */
export const isActive = (state: UploadState): boolean =>
  state !== "ready" && state !== "failed";
