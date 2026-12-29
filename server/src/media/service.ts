// Media uploads (05 §3.4). The client commits the SHA-256 of a file, gets
// presigned URLs and uploads straight to the bucket. On `complete` the server
// reads the object back and refuses it unless the bytes match the commitment.
//
// Everything is private. A file is readable through a presigned GET that the
// server hands out after checking who is asking: the owner, or a member of the
// file's game once an intent has committed the file.
import {
  MAX_AVATAR_BYTES,
  MAX_MEDIA_BYTES,
  MAX_THUMB_BYTES,
  type MediaKind,
  mediaKindOf,
  type MediaPurpose,
  type MediaStatus,
  type MediaVariant,
  MULTIPART_PART_SIZE,
  PURPOSE_KINDS,
  SINGLE_UPLOAD_MAX_BYTES,
} from "@jetlag/api";
import type { Clock } from "@jetlag/time";
import type { AccessResolver } from "../api/context.ts";
import { problem } from "../api/problems.ts";
import {
  type ObjectStorage,
  ObjectStorageError,
  type PresignedUrl,
} from "../drivers/s3.ts";
import { originalKey, thumbKey } from "./keys.ts";
import { zWaveform } from "./protocol.ts";
import type { MediaRecord, MediaStore } from "./store.ts";

/** Key of the processed file in `MediaRecord.derivedKeys`. */
export const DERIVED_MAIN = "main";
/** Key of the processed 320 px preview in `MediaRecord.derivedKeys`. */
export const DERIVED_THUMB = "thumb";
/** Key of the early 320 px preview, made from the client's thumb. */
export const DERIVED_PREVIEW = "preview";

const PURPOSES_WITH_GAME: Record<
  MediaPurpose,
  "required" | "optional" | "never"
> = {
  answer_photo: "required",
  evidence: "required",
  chat: "optional",
  avatar: "never",
};

/**
 * Who may see the files of a game. A file is as visible as the event that
 * names it (a hider-team message or hider-only evidence is in no seeker's
 * stream), so the file is too (05 §4.5).
 */
export interface MediaAudience {
  /** May this user see an event that holds the file? Called for game files. */
  canSee(userId: string, record: MediaRecord): Promise<boolean>;
}

export interface MediaServiceOptions {
  storage: ObjectStorage;
  /**
   * Without it, game files are visible to their owner only: a file is never
   * shown on a guess about which event it belongs to.
   */
  audience?: MediaAudience;
  store: MediaStore;
  clock: Clock;
  /** How long upload URLs live (05 §3.4 step 5). */
  uploadExpiry?: Temporal.Duration;
  /** How long download URLs live. */
  downloadExpiry?: Temporal.Duration;
  /** Size of each multipart part. At least 5 MiB, the S3 minimum. */
  partSize?: number;
  /** Files up to this size are uploaded with one PUT. */
  singleUploadMaxBytes?: number;
}

export interface CreateMediaInput {
  purpose: MediaPurpose;
  gameId?: string | undefined;
  mime: string;
  bytes: number;
  sha256: string;
  thumbSha256?: string | undefined;
}

export type UploadPlan =
  | {
    kind: "single";
    url: string;
    headers: Record<string, string>;
    expiresAt: Temporal.Instant;
  }
  | {
    kind: "multipart";
    uploadId: string;
    partSize: number;
    parts: { n: number; url: string }[];
    expiresAt: Temporal.Instant;
  };

export interface CreatedMedia {
  mediaId: string;
  status: MediaStatus;
  thumb: PresignedUrl | null;
  upload: UploadPlan;
}

export interface ResumeView {
  mediaId: string;
  status: MediaStatus;
  /** Null once the preview is in the bucket. */
  thumb: PresignedUrl | null;
  upload:
    | {
      kind: "single";
      uploaded: boolean;
      url: string;
      headers: Record<string, string>;
      expiresAt: Temporal.Instant;
    }
    | {
      kind: "multipart";
      uploadId: string;
      partSize: number;
      completed: { n: number; etag: string; size: number }[];
      remaining: { n: number; url: string }[];
      expiresAt: Temporal.Instant;
    };
}

export interface MediaView {
  id: string;
  purpose: MediaPurpose;
  gameId: string | null;
  status: MediaStatus;
  mime: string | null;
  bytes: number | null;
  width: number | null;
  height: number | null;
  duration: Temporal.Duration | null;
  waveform: number[] | null;
  createdAt: Temporal.Instant;
  committedAt: Temporal.Instant | null;
  thumb: { url: string; expiresAt: Temporal.Instant } | null;
  download: { url: string; expiresAt: Temporal.Instant } | null;
  variants: MediaVariant[];
}

/**
 * Which key of `MediaRecord.derivedKeys` holds which size and format (the
 * names the worker gives its files, `workers/media/src/process.ts`). A
 * picture's `main` is its 2048 px JPEG; a video's `poster` is its 1024 px one.
 */
const VARIANT_KEYS: readonly {
  size: MediaVariant["size"];
  format: MediaVariant["format"];
  keys: readonly string[];
  /** Only a picture has it: for a video `main` is the video. */
  image?: true;
}[] = [
  { size: 320, format: "jpeg", keys: [DERIVED_THUMB, DERIVED_PREVIEW] },
  { size: 1024, format: "jpeg", keys: ["jpeg1024", "poster"] },
  { size: 2048, format: "jpeg", keys: [DERIVED_MAIN], image: true },
  { size: 320, format: "avif", keys: ["avif320"] },
  { size: 1024, format: "avif", keys: ["avif1024"] },
  { size: 2048, format: "avif", keys: ["avif2048"] },
];

const asPresigned = (p: PresignedUrl) => ({
  url: p.url,
  headers: p.headers,
  expiresAt: p.expiresAt,
});

export class MediaService {
  readonly #storage: ObjectStorage;
  readonly #store: MediaStore;
  readonly #clock: Clock;
  readonly #uploadExpiry: Temporal.Duration;
  readonly #downloadExpiry: Temporal.Duration;
  readonly #partSize: number;
  readonly #singleMax: number;
  readonly #audience: MediaAudience | undefined;
  /** One `complete` per file at a time, so a retry waits for the first. */
  readonly #completing = new Map<string, Promise<MediaStatus>>();

  constructor(options: MediaServiceOptions) {
    this.#storage = options.storage;
    this.#store = options.store;
    this.#clock = options.clock;
    this.#uploadExpiry = options.uploadExpiry ??
      Temporal.Duration.from({ hours: 6 });
    this.#downloadExpiry = options.downloadExpiry ??
      Temporal.Duration.from({ minutes: 15 });
    this.#partSize = options.partSize ?? MULTIPART_PART_SIZE;
    this.#singleMax = options.singleUploadMaxBytes ?? SINGLE_UPLOAD_MAX_BYTES;
    this.#audience = options.audience;
  }

  /** Records the receipt time of the intent that uses this file. */
  markCommitted(mediaId: string, at: Temporal.Instant): void {
    this.#store.markCommitted(mediaId, at);
  }

  async create(
    userId: string,
    input: CreateMediaInput,
    access: AccessResolver,
  ): Promise<CreatedMedia> {
    const kind = mediaKindOf(input.mime);
    if (kind === undefined || !PURPOSE_KINDS[input.purpose].includes(kind)) {
      throw problem("media.type_not_allowed", {
        params: { purpose: input.purpose, mime: input.mime },
      });
    }
    const maxBytes = input.purpose === "avatar"
      ? MAX_AVATAR_BYTES
      : MAX_MEDIA_BYTES[kind];
    if (input.bytes > maxBytes) {
      throw problem("media.too_large", { params: { maxBytes } });
    }
    this.#checkShape(input, kind);
    await this.#authorizeGame(userId, input, access);

    const id = `med_${crypto.randomUUID()}`;
    const key = originalKey(id);
    const multipart = input.bytes > this.#singleMax;
    const expires = this.#uploadExpiry;
    const storage = this.#storage;

    const thumb = input.thumbSha256 === undefined ? null : asPresigned(
      await storage.presignPut(thumbKey(id), {
        expires,
        sha256: input.thumbSha256,
      }),
    );

    let upload: UploadPlan;
    let uploadId: string | null = null;
    if (multipart) {
      uploadId = await storage.createMultipartUpload(key);
      const count = Math.ceil(input.bytes / this.#partSize);
      const parts = await this.#presignParts(
        key,
        uploadId,
        Array.from({ length: count }, (_, i) => i + 1),
      );
      upload = {
        kind: "multipart",
        uploadId,
        partSize: this.#partSize,
        parts: parts.urls,
        expiresAt: parts.expiresAt,
      };
    } else {
      const put = await storage.presignPut(key, {
        expires,
        sha256: input.sha256,
      });
      upload = { kind: "single", ...asPresigned(put) };
    }

    try {
      this.#store.insert({
        id,
        ownerUserId: userId,
        gameId: input.gameId ?? null,
        purpose: input.purpose,
        declaredSha256: input.sha256,
        declaredThumbSha256: input.thumbSha256 ?? null,
        mime: input.mime,
        bytes: input.bytes,
        bucketKey: key,
        multipartUploadId: uploadId,
        partSize: multipart ? this.#partSize : null,
        createdAt: this.#clock.now(),
      });
    } catch (error) {
      if (uploadId !== null) {
        await storage.abortMultipartUpload(key, uploadId).catch(() => {});
      }
      throw error;
    }
    return { mediaId: id, status: "pending", thumb, upload };
  }

  /** The viewer-independent rules about which fields go with which purpose. */
  #checkShape(input: CreateMediaInput, kind: MediaKind): void {
    const rule = PURPOSES_WITH_GAME[input.purpose];
    const errors: {
      pointer: string;
      code: "validation.required" | "validation.invalid_value";
      params: Record<string, never>;
    }[] = [];
    if (rule === "required" && input.gameId === undefined) {
      errors.push({
        pointer: "/gameId",
        code: "validation.required",
        params: {},
      });
    }
    if (rule === "never" && input.gameId !== undefined) {
      errors.push({
        pointer: "/gameId",
        code: "validation.invalid_value",
        params: {},
      });
    }
    if (input.thumbSha256 !== undefined && kind === "audio") {
      errors.push({
        pointer: "/thumbSha256",
        code: "validation.invalid_value",
        params: {},
      });
    }
    if (errors.length > 0) throw problem("media.invalid_request", { errors });
  }

  async #authorizeGame(
    userId: string,
    input: CreateMediaInput,
    access: AccessResolver,
  ): Promise<void> {
    if (input.gameId === undefined) return;
    // Without a resolver nobody can be shown to belong to the game.
    const roles = await access.gameRoles?.(userId, input.gameId);
    if (!roles?.member) throw problem("auth.forbidden");
    if (input.purpose === "answer_photo" && !roles.currentHider) {
      throw problem("auth.forbidden");
    }
  }

  async #presignParts(
    key: string,
    uploadId: string,
    numbers: readonly number[],
  ): Promise<
    { urls: { n: number; url: string }[]; expiresAt: Temporal.Instant }
  > {
    const signed = await Promise.all(numbers.map(async (n) => ({
      n,
      presigned: await this.#storage.presignPart(key, uploadId, n, {
        expires: this.#uploadExpiry,
      }),
    })));
    return {
      urls: signed.map((s) => ({ n: s.n, url: s.presigned.url })),
      expiresAt: signed[0]?.presigned.expiresAt ??
        this.#clock.now().add(this.#uploadExpiry),
    };
  }

  /** The owner's record, or `media.not_found`. Others can't tell it exists. */
  #owned(userId: string, id: string): MediaRecord {
    const record = this.#store.get(id);
    if (
      record === undefined || record.ownerUserId !== userId ||
      record.status === "deleted"
    ) {
      throw problem("media.not_found");
    }
    return record;
  }

  async resume(userId: string, id: string): Promise<ResumeView> {
    const record = this.#owned(userId, id);
    if (record.status !== "pending" && record.status !== "uploading") {
      throw problem("media.state_invalid", {
        params: { status: record.status },
      });
    }
    this.#store.markUploading(id);
    const storage = this.#storage;
    const expires = this.#uploadExpiry;
    const thumb = record.declaredThumbSha256 !== null &&
        await storage.head(thumbKey(id)) === null
      ? asPresigned(
        await storage.presignPut(thumbKey(id), {
          expires,
          sha256: record.declaredThumbSha256,
        }),
      )
      : null;

    if (record.multipartUploadId === null) {
      const put = await storage.presignPut(record.bucketKey, {
        expires,
        sha256: record.declaredSha256,
      });
      const uploaded = await storage.head(record.bucketKey) !== null;
      return {
        mediaId: id,
        status: "uploading" as const,
        thumb,
        upload: { kind: "single" as const, uploaded, ...asPresigned(put) },
      };
    }

    const partSize = record.partSize ?? this.#partSize;
    let completed;
    try {
      completed = await storage.listParts(
        record.bucketKey,
        record.multipartUploadId,
      );
    } catch (error) {
      if (
        error instanceof ObjectStorageError && error.s3Code === "NoSuchUpload"
      ) {
        throw problem("media.state_invalid", {
          params: { status: record.status },
        });
      }
      throw error;
    }
    const count = Math.ceil(record.bytes / partSize);
    const have = new Set(completed.map((p) => p.n));
    const missing = Array.from({ length: count }, (_, i) => i + 1)
      .filter((n) => !have.has(n));
    const remaining = await this.#presignParts(
      record.bucketKey,
      record.multipartUploadId,
      missing,
    );
    return {
      mediaId: id,
      status: "uploading" as const,
      thumb,
      upload: {
        kind: "multipart" as const,
        uploadId: record.multipartUploadId,
        partSize,
        completed,
        remaining: remaining.urls,
        expiresAt: remaining.expiresAt,
      },
    };
  }

  complete(
    userId: string,
    id: string,
    parts: readonly { n: number; etag: string }[],
  ): Promise<MediaStatus> {
    const record = this.#owned(userId, id);
    const running = this.#completing.get(id);
    if (running !== undefined) return running;
    const task = this.#complete(record, parts).finally(() =>
      this.#completing.delete(id)
    );
    this.#completing.set(id, task);
    return task;
  }

  async #complete(
    record: MediaRecord,
    parts: readonly { n: number; etag: string }[],
  ): Promise<MediaStatus> {
    switch (record.status) {
      case "uploaded":
      case "processing":
      case "ready":
        // A retry of a `complete` that worked.
        return record.status;
      case "rejected":
      case "deleted":
        throw problem("media.state_invalid", {
          params: { status: record.status },
        });
      case "pending":
      case "uploading":
        break;
    }
    const storage = this.#storage;
    const id = record.id;

    // The preview first: it is small, and a missing one is cheap to report
    // before a multipart upload is finalised.
    if (record.declaredThumbSha256 !== null) {
      const thumb = await storage.head(thumbKey(id));
      if (thumb === null) {
        throw problem("media.incomplete", { params: { part: "thumb" } });
      }
      if (thumb.size > MAX_THUMB_BYTES) {
        await this.#reject(record);
        throw problem("media.too_large", {
          params: { part: "thumb", maxBytes: MAX_THUMB_BYTES },
        });
      }
      const hashed = await storage.sha256(thumbKey(id));
      if (hashed === null) {
        throw problem("media.incomplete", { params: { part: "thumb" } });
      }
      if (hashed.sha256 !== record.declaredThumbSha256) {
        await this.#reject(record);
        throw problem("media.hash_mismatch", { params: { part: "thumb" } });
      }
    }

    if (record.multipartUploadId !== null) {
      await this.#finishMultipart(record, parts);
    }

    const info = await storage.head(record.bucketKey);
    if (info === null) {
      throw problem("media.incomplete", { params: { part: "file" } });
    }
    if (info.size !== record.bytes) {
      await this.#reject(record);
      throw problem("media.size_mismatch");
    }
    const hashed = await storage.sha256(record.bucketKey);
    if (hashed === null) {
      throw problem("media.incomplete", { params: { part: "file" } });
    }
    if (hashed.size !== record.bytes) {
      await this.#reject(record);
      throw problem("media.size_mismatch");
    }
    if (hashed.sha256 !== record.declaredSha256) {
      await this.#reject(record);
      throw problem("media.hash_mismatch", { params: { part: "file" } });
    }
    this.#store.markUploaded(id, this.#clock.now());
    return "uploaded";
  }

  async #finishMultipart(
    record: MediaRecord,
    given: readonly { n: number; etag: string }[],
  ): Promise<void> {
    const storage = this.#storage;
    const uploadId = record.multipartUploadId!;
    let listed;
    try {
      listed = await storage.listParts(record.bucketKey, uploadId);
    } catch (error) {
      if (
        error instanceof ObjectStorageError && error.s3Code === "NoSuchUpload"
      ) {
        // An earlier `complete` finished the upload but died before it could
        // update the row. The object is checked below.
        if (await storage.head(record.bucketKey) !== null) return;
        throw problem("media.state_invalid", {
          params: { status: record.status },
        });
      }
      throw error;
    }

    const partSize = record.partSize ?? this.#partSize;
    const count = Math.ceil(record.bytes / partSize);
    const byNumber = new Map(listed.map((p) => [p.n, p]));
    const missing = Array.from({ length: count }, (_, i) => i + 1)
      .filter((n) => !byNumber.has(n));
    if (missing.length > 0) {
      throw problem("media.incomplete", {
        params: { part: "file", missing: missing.length, first: missing[0]! },
      });
    }
    const expectedSize = (n: number) =>
      n < count ? partSize : record.bytes - partSize * (count - 1);
    if (listed.some((p) => p.n > count || p.size !== expectedSize(p.n))) {
      await this.#reject(record);
      throw problem("media.size_mismatch");
    }
    // What the client sends must be what the bucket has.
    const sameParts = given.length === listed.length &&
      given.every((p) => byNumber.get(p.n)?.etag === bare(p.etag));
    if (!sameParts) throw problem("media.parts_mismatch");

    await storage.completeMultipartUpload(
      record.bucketKey,
      uploadId,
      listed.map((p) => ({ n: p.n, etag: p.etag })),
    );
  }

  /** Deletes what was uploaded. A rejected file is final: upload again as a new file. */
  async #reject(record: MediaRecord): Promise<void> {
    const storage = this.#storage;
    if (record.multipartUploadId !== null) {
      await storage.abortMultipartUpload(
        record.bucketKey,
        record.multipartUploadId,
      ).catch(() => {});
    }
    await storage.delete(record.bucketKey).catch(() => {});
    await storage.delete(thumbKey(record.id)).catch(() => {});
    this.#store.markRejected(record.id);
  }

  /** May this viewer see the record at all? */
  async #canView(
    userId: string,
    record: MediaRecord,
    access: AccessResolver,
  ): Promise<boolean> {
    if (record.status === "deleted") return false;
    if (record.ownerUserId === userId) return true;
    // Others see a file once an intent has committed it, and never one that
    // was rejected.
    if (
      record.gameId === null || record.committedAt === null ||
      record.status === "rejected"
    ) {
      return false;
    }
    const roles = await access.gameRoles?.(userId, record.gameId);
    if (roles?.member !== true) return false;
    // Membership is not enough: a hider-team chat file or hider-only evidence
    // never reaches a seeker or a spectator (05 §4.5).
    return await this.#audience?.canSee(userId, record) === true;
  }

  async get(
    userId: string,
    id: string,
    access: AccessResolver,
  ): Promise<MediaView> {
    const record = this.#store.get(id);
    if (
      record === undefined || !(await this.#canView(userId, record, access))
    ) {
      throw problem("media.not_found");
    }
    const owner = record.ownerUserId === userId;
    const expires = this.#downloadExpiry;
    const live = record.status !== "rejected";

    // Files the client made can carry GPS and other metadata. Only the
    // uploader is ever served those, and only until the worker's files exist.
    // Everybody else gets worker-made files: the early preview first, then the
    // full set.
    const derived = record.derivedKeys;
    const workerThumb = derived?.[DERIVED_THUMB] ?? derived?.[DERIVED_PREVIEW];
    let thumbKeyToServe: string | undefined = workerThumb;
    if (
      thumbKeyToServe === undefined && owner &&
      record.declaredThumbSha256 !== null &&
      await this.#storage.head(thumbKey(id)) !== null
    ) {
      thumbKeyToServe = thumbKey(id);
    }
    const thumb = live && thumbKeyToServe !== undefined
      ? await this.#presignGet(thumbKeyToServe, expires)
      : null;

    let downloadKey: string | undefined = derived?.[DERIVED_MAIN];
    if (
      downloadKey === undefined && owner &&
      (record.status === "uploaded" || record.status === "processing")
    ) {
      downloadKey = record.bucketKey;
    }
    const download = live && downloadKey !== undefined
      ? await this.#presignGet(downloadKey, expires)
      : null;

    // Only what the worker made: nothing the client made reaches the list.
    const variants: MediaVariant[] = [];
    if (live && derived !== undefined && derived !== null) {
      const isImage = record.mime?.startsWith("image/") === true;
      for (const variant of VARIANT_KEYS) {
        if (variant.image === true && !isImage) continue;
        const key = variant.keys.map((name) => derived[name]).find((k) =>
          k !== undefined
        );
        if (key === undefined) continue;
        const signed = await this.#presignGet(key, expires);
        variants.push({
          size: variant.size,
          format: variant.format,
          url: signed.url,
          expiresAt: signed.expiresAt,
        });
      }
    }

    return {
      id: record.id,
      purpose: record.purpose,
      gameId: record.gameId,
      // Others see "processing" until the full files are ready.
      status: !owner && (record.status === "uploaded" ||
          record.status === "processing")
        ? "processing"
        : record.status,
      mime: record.mime,
      bytes: record.bytes,
      width: record.width,
      height: record.height,
      duration: record.duration,
      waveform: await this.waveformOf(record),
      createdAt: record.createdAt,
      committedAt: record.committedAt,
      thumb,
      download,
      variants,
    };
  }

  /**
   * The peaks of a processed voice message. The worker keeps them in a small
   * file next to the audio (`derived.waveform`), so this reads that file.
   * `null` for anything else, or if the file is missing or damaged.
   */
  async waveformOf(record: MediaRecord): Promise<number[] | null> {
    const key = record.derivedKeys?.["waveform"];
    if (record.status !== "ready" || key === undefined) return null;
    try {
      const object = await this.#storage.get(key);
      if (object === null) return null;
      const parsed = zWaveform.safeParse(
        JSON.parse(await new Response(object.body).text()),
      );
      return parsed.success ? parsed.data.peaks : null;
    } catch {
      return null;
    }
  }

  async #presignGet(key: string, expires: Temporal.Duration) {
    const p = await this.#storage.presignGet(key, { expires });
    return { url: p.url, expiresAt: p.expiresAt };
  }
}

/** Quotes and XML escapes don't matter when comparing ETags. */
function bare(etag: string): string {
  return etag.replaceAll(/&#34;|&quot;|"/g, "");
}
