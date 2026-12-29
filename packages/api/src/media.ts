// Media upload routes (05 §3.4, §4.2). The client commits the SHA-256 of the
// file when it creates the media record, then uploads straight to the bucket
// with presigned URLs. Uploads of 8 MiB or less are one PUT, larger ones are
// S3 multipart uploads that can be resumed with `ListParts`.
import { zDuration, zInstant } from "@jetlag/time";
import { z } from "zod";
import { problemErrors, route } from "./contract.ts";

const MiB = 1024 * 1024;

export const MEDIA_PURPOSES = [
  /** A photo answer. Only the current hider sends these. */
  "answer_photo",
  /** Evidence for a curse or a found-the-hider claim: photo or video. */
  "evidence",
  /** Chat message media: image, video or voice message. */
  "chat",
  /** A profile picture. Never tied to a game. */
  "avatar",
] as const;
export type MediaPurpose = (typeof MEDIA_PURPOSES)[number];

export const MEDIA_KINDS = ["image", "video", "audio"] as const;
export type MediaKind = (typeof MEDIA_KINDS)[number];

/** MIME types the server accepts, by kind. The worker sniffs the real type. */
export const MEDIA_MIME_TYPES: Record<MediaKind, readonly string[]> = {
  image: [
    "image/jpeg",
    "image/png",
    "image/webp",
    "image/heic",
    "image/heif",
    "image/avif",
  ],
  video: ["video/mp4", "video/quicktime", "video/webm"],
  audio: [
    "audio/mp4",
    "audio/aac",
    "audio/mpeg",
    "audio/ogg",
    "audio/webm",
    "audio/x-m4a",
  ],
};

/** Which kinds each purpose accepts. */
export const PURPOSE_KINDS: Record<MediaPurpose, readonly MediaKind[]> = {
  answer_photo: ["image"],
  evidence: ["image", "video"],
  chat: ["image", "video", "audio"],
  avatar: ["image"],
};

/** Largest upload by kind. The media worker enforces tighter limits later. */
export const MAX_MEDIA_BYTES: Record<MediaKind, number> = {
  image: 25 * MiB,
  video: 250 * MiB,
  audio: 25 * MiB,
};

export const MAX_AVATAR_BYTES = 10 * MiB;
/** The separate 320 px preview (05 §3.4 step 1). */
export const MAX_THUMB_BYTES = 1 * MiB;

/** One PUT up to this size, multipart above (05 §3.4 step 2). */
export const SINGLE_UPLOAD_MAX_BYTES = 8 * MiB;
export const MULTIPART_PART_SIZE = 8 * MiB;

export function mediaKindOf(mime: string): MediaKind | undefined {
  return MEDIA_KINDS.find((kind) => MEDIA_MIME_TYPES[kind].includes(mime));
}

export const MEDIA_STATUSES = [
  "pending",
  "uploading",
  "uploaded",
  "processing",
  "ready",
  "rejected",
  "deleted",
] as const;
export type MediaStatus = (typeof MEDIA_STATUSES)[number];

/** Lowercase hex SHA-256 of the file. */
export const zSha256 = z.string().regex(/^[0-9a-f]{64}$/);

export const zMediaId = z.string().regex(/^med_[0-9a-f-]{36}$/);

/** A presigned request. The client must send `headers` exactly as given. */
export const zPresignedRequest = z.object({
  url: z.url(),
  headers: z.record(z.string(), z.string()),
  expiresAt: zInstant,
});
export type PresignedRequest = z.infer<typeof zPresignedRequest>;

const zPart = z.object({ n: z.number().int().min(1), url: z.url() });

export const zUploadPlan = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("single"),
    url: z.url(),
    headers: z.record(z.string(), z.string()),
    expiresAt: zInstant,
  }),
  z.object({
    kind: z.literal("multipart"),
    uploadId: z.string(),
    partSize: z.number().int(),
    parts: z.array(zPart),
    expiresAt: zInstant,
  }),
]);
export type UploadPlan = z.infer<typeof zUploadPlan>;

export const zCreateMedia = z.object({
  purpose: z.enum(MEDIA_PURPOSES),
  gameId: z.string().min(1).optional(),
  mime: z.string().min(1).max(100),
  bytes: z.number().int().min(1),
  sha256: zSha256,
  thumbSha256: zSha256.optional(),
});

export const zCreateMediaOutput = z.object({
  mediaId: zMediaId,
  status: z.enum(MEDIA_STATUSES),
  /** Present when `thumbSha256` was sent. */
  thumb: zPresignedRequest.nullable(),
  upload: zUploadPlan,
});

const zCompletedPart = z.object({
  n: z.number().int().min(1),
  etag: z.string(),
  size: z.number().int(),
});

/** What the client still has to do, from the bucket's point of view. */
export const zResumeOutput = z.object({
  mediaId: zMediaId,
  status: z.enum(MEDIA_STATUSES),
  /** Null once the thumbnail is in the bucket. */
  thumb: zPresignedRequest.nullable(),
  upload: z.discriminatedUnion("kind", [
    z.object({
      kind: z.literal("single"),
      /** The object is already in the bucket. */
      uploaded: z.boolean(),
      url: z.url(),
      headers: z.record(z.string(), z.string()),
      expiresAt: zInstant,
    }),
    z.object({
      kind: z.literal("multipart"),
      uploadId: z.string(),
      partSize: z.number().int(),
      completed: z.array(zCompletedPart),
      /** Fresh URLs for the parts that are not in the bucket yet. */
      remaining: z.array(zPart),
      expiresAt: zInstant,
    }),
  ]),
});

export const zCompleteMedia = z.object({
  id: zMediaId,
  /** Multipart only: the parts the client believes are uploaded. */
  parts: z.array(z.object({ n: z.number().int().min(1), etag: z.string() }))
    .max(10_000).default([]),
});

/** The widths the media worker makes of a picture (and of a video's poster). */
export const MEDIA_VARIANT_SIZES = [320, 1024, 2048] as const;
export type MediaVariantSize = (typeof MEDIA_VARIANT_SIZES)[number];
export const MEDIA_VARIANT_FORMATS = ["jpeg", "avif"] as const;
export type MediaVariantFormat = (typeof MEDIA_VARIANT_FORMATS)[number];

/** One size and format of a picture, with a short-lived presigned GET. */
export const zMediaVariant = z.object({
  size: z.union([z.literal(320), z.literal(1024), z.literal(2048)]),
  format: z.enum(MEDIA_VARIANT_FORMATS),
  url: z.url(),
  expiresAt: zInstant,
});
export type MediaVariant = z.infer<typeof zMediaVariant>;

export const zMediaView = z.object({
  id: zMediaId,
  purpose: z.enum(MEDIA_PURPOSES),
  gameId: z.string().nullable(),
  status: z.enum(MEDIA_STATUSES),
  mime: z.string().nullable(),
  bytes: z.number().int().nullable(),
  /** Pixels of the processed image or video. `null` until the worker is done. */
  width: z.number().int().nullable(),
  height: z.number().int().nullable(),
  /** Length of a processed video or voice message. */
  duration: zDuration.nullable(),
  /** About 100 peaks, 0 to 255, of a processed voice message. */
  waveform: z.array(z.number().int().min(0).max(255)).nullable(),
  createdAt: zInstant,
  committedAt: zInstant.nullable(),
  /** Short-lived presigned GET of the preview, if it is uploaded. */
  thumb: z.object({ url: z.url(), expiresAt: zInstant }).nullable(),
  /** Short-lived presigned GET of the file, if this viewer may have it. */
  download: z.object({ url: z.url(), expiresAt: zInstant }).nullable(),
  /**
   * The worker's pictures at 320, 1024 and 2048 px, JPEG and AVIF, as far as
   * they exist (a video has its poster at 1024 and its preview at 320, JPEG
   * only). Empty until the worker has made them.
   */
  variants: z.array(zMediaVariant),
});

const userPolicy = { kind: "user", verified: true } as const;
const tags = ["media"] as const;

export const mediaRoutes = {
  create: route({
    method: "POST",
    path: "/v1/media",
    summary: "Commit a file's hash and get presigned upload URLs",
    tags,
    policy: { ...userPolicy, rateLimit: "user.default" },
    input: zCreateMedia,
    output: zCreateMediaOutput,
    errors: problemErrors(
      "auth.forbidden",
      "media.invalid_request",
      "media.type_not_allowed",
      "media.too_large",
      "media.unavailable",
    ),
  }),
  upload: route({
    method: "GET",
    path: "/v1/media/{id}/upload",
    summary: "Resume an upload: completed parts and fresh URLs for the rest",
    tags,
    policy: userPolicy,
    input: z.object({ id: zMediaId }),
    output: zResumeOutput,
    errors: problemErrors(
      "media.not_found",
      "media.state_invalid",
      "media.unavailable",
    ),
  }),
  complete: route({
    method: "POST",
    // `{id}:complete` (05 §4.2) is not a path oRPC can match: a parameter
    // must be a whole segment.
    path: "/v1/media/{id}/complete",
    summary: "Finish an upload and check the file against its committed hash",
    tags,
    policy: userPolicy,
    input: zCompleteMedia,
    output: z.object({ mediaId: zMediaId, status: z.enum(MEDIA_STATUSES) }),
    errors: problemErrors(
      "media.not_found",
      "media.state_invalid",
      "media.incomplete",
      "media.parts_mismatch",
      "media.size_mismatch",
      "media.hash_mismatch",
      "media.unavailable",
    ),
  }),
  get: route({
    method: "GET",
    path: "/v1/media/{id}",
    summary: "A media record with short-lived presigned download URLs",
    tags,
    policy: userPolicy,
    input: z.object({ id: zMediaId }),
    output: zMediaView,
    errors: problemErrors("media.not_found", "media.unavailable"),
  }),
};
