// What the api and the media worker say to each other (05 §3.4 step 7). The
// api sends one file to process. The worker answers when it is done, and it
// never touches the database: the api records the answer.
import { MEDIA_KINDS, zMediaId, zSha256 } from "@jetlag/api";
import { z } from "zod";

export const zProcessRequest = z.object({
  mediaId: zMediaId,
  kind: z.enum(MEDIA_KINDS),
  /** The type the client declared. Only used to report. */
  mime: z.string().min(1).max(100),
  /** Size and hash the client committed to. */
  bytes: z.number().int().min(1),
  sha256: zSha256,
  /**
   * `preview` makes only the 320 px preview from the client's own thumb, fast,
   * so others see something before the full files exist. `full` is the rest.
   */
  step: z.enum(["preview", "full"]).default("full"),
  /** Hash the client committed to for its thumb. Needed for `preview`. */
  thumbSha256: zSha256.nullable().default(null),
});
export type ProcessRequest = z.input<typeof zProcessRequest>;
export type ParsedProcessRequest = z.infer<typeof zProcessRequest>;

/** Why a file is refused. These are final: the same file is refused again. */
export const REJECT_REASONS = [
  /** The file is gone, and the worker has no result for it. */
  "missing",
  /** The bytes are not the bytes the client committed to. */
  "hash_mismatch",
  "size_mismatch",
  /** The content is not of the declared kind. */
  "type_mismatch",
  /** A decoder can't read it. */
  "unreadable",
  /** Pixels or dimensions above the limit. */
  "too_large",
  /** Duration above the limit. */
  "too_long",
  /** A video without a picture or a voice message without sound. */
  "no_stream",
] as const;
export type RejectReason = (typeof REJECT_REASONS)[number];

export const zProcessResult = z.discriminatedUnion("outcome", [
  z.object({
    outcome: z.literal("ready"),
    /** Type and size of the main file. */
    mime: z.string(),
    bytes: z.number().int(),
    width: z.number().int().nullable(),
    height: z.number().int().nullable(),
    /** ISO 8601 duration, for video and voice. */
    duration: z.string().regex(/^PT/).nullable(),
    /** Logical name to bucket key. `main` is always there. */
    derived: z.record(z.string(), z.string()),
  }),
  z.object({
    outcome: z.literal("preview"),
    derived: z.record(z.string(), z.string()),
  }),
  z.object({
    outcome: z.literal("rejected"),
    reason: z.enum(REJECT_REASONS),
  }),
]);
export type ProcessResult = z.infer<typeof zProcessResult>;

/** Content of `waveform.json`: the loudness of a voice message. */
export const zWaveform = z.object({
  /** `WAVEFORM_PEAKS` integers from 0 to 255, relative to the loudest peak. */
  peaks: z.array(z.number().int().min(0).max(255)),
});
export type Waveform = z.infer<typeof zWaveform>;

export const WAVEFORM_PEAKS = 100;
