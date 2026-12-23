// Client error reports (05 §9.4): the wire schema for `POST /v1/telemetry/errors`
// and the admin views of the stored fingerprints.
import { zInstant } from "@jetlag/time";
import { z } from "zod";
import { REPORT_LIMITS } from "./scrub.ts";

export const REPORT_KINDS = [
  "js_error",
  "unhandled_rejection",
  "webview_crash",
  "native_crash",
  "hang",
  "anr",
] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];

export const REPORT_PLATFORMS = ["web", "ios", "android"] as const;

/** A JS frame has a file, a native frame has an image, its UUID and an offset. */
export const zJsFrame = z.object({
  file: z.string().max(500),
  line: z.int().min(0).max(10_000_000),
  col: z.int().min(0).max(10_000_000),
  fn: z.string().max(200).optional(),
});
export const zNativeFrame = z.object({
  image: z.string().max(200),
  uuid: z.string().max(64),
  offset: z.int().min(0),
});
export const zFrame = z.union([zJsFrame, zNativeFrame]);
export type Frame = z.infer<typeof zFrame>;

export const zRelease = z.object({
  /** Live-update bundle id, the key of the source maps. */
  bundleId: z.string().min(1).max(64),
  /** Native build number, 0 on the web. */
  nativeBuild: z.int().min(0),
  bridge: z.object({ major: z.int().min(0), minor: z.int().min(0) }),
});

export const zErrorReport = z.object({
  kind: z.enum(REPORT_KINDS),
  platform: z.enum(REPORT_PLATFORMS),
  release: zRelease,
  os: z.string().max(64),
  /** A coarse model class, never a serial number or an exact model. */
  device: z.object({ modelClass: z.string().max(32) }),
  occurredAt: zInstant,
  name: z.string().max(200),
  message: z.string().max(4000),
  frames: z.array(zFrame).max(200),
  /** A route pattern such as `/games/:id/map`. */
  route: z.string().max(300).optional(),
  /** Event names only, no parameters. */
  breadcrumbs: z.array(z.string().max(100)).max(REPORT_LIMITS.breadcrumbs),
  /** How many times this happened since the last report. */
  count: z.int().min(1).max(100_000),
});
export type ErrorReport = z.output<typeof zErrorReport>;
/** The JSON form of a report, as the client sends it. */
export type ErrorReportWire = z.input<typeof zErrorReport>;

export const zErrorBatch = z.object({
  /** Random id the client keeps for the install. Only used to rate-limit. */
  deviceId: z.string().min(8).max(64).regex(/^[A-Za-z0-9_-]+$/),
  reports: z.array(zErrorReport).min(1).max(REPORT_LIMITS.batch),
});
export type ErrorBatchWire = z.input<typeof zErrorBatch>;

export const zErrorBatchResult = z.object({ accepted: z.int().min(0) });

// ---- Admin views ----

export const zResolvedFrame = z.object({
  file: z.string(),
  line: z.int().nullable(),
  col: z.int().nullable(),
  fn: z.string().nullable(),
  /** Where the frame came from before resolution. */
  generated: z.string(),
});
export type ResolvedFrame = z.infer<typeof zResolvedFrame>;

export const SYMBOLICATION_STATES = [
  /** Every frame was mapped. */
  "resolved",
  /** Some frames were mapped. */
  "partial",
  /** The maps of this bundle were not found in the symbols bucket. */
  "missing_maps",
  /** Native reports are resolved offline with `tools/symbolicate`. */
  "unsupported",
] as const;

export const zErrorSummary = z.object({
  fingerprint: z.string(),
  kind: z.enum(REPORT_KINDS),
  name: z.string(),
  message: z.string(),
  firstSeen: zInstant,
  lastSeen: zInstant,
  count: z.int(),
  releases: z.array(z.string()),
  /** The sample stack has been mapped through the source maps. */
  symbolicated: z.boolean(),
});
export type ErrorSummary = z.output<typeof zErrorSummary>;

export const zErrorDetail = zErrorSummary.extend({
  sample: zErrorReport,
  /** `null` while nothing has tried to resolve it. */
  symbolication: z.enum(SYMBOLICATION_STATES).nullable(),
  /** The sample stack with source positions, `null` until it is resolved. */
  stack: z.array(zResolvedFrame).nullable(),
});
export type ErrorDetail = z.output<typeof zErrorDetail>;
