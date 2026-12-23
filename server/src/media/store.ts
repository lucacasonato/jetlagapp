// `media_objects` rows (05 §3.3) and the processing job that follows an upload.
import type { MediaPurpose, MediaStatus } from "@jetlag/api";
import type { DatabaseSync } from "node:sqlite";
import { instantFromDb, instantToDb, transaction } from "../db/mod.ts";

export interface MediaRecord {
  id: string;
  ownerUserId: string;
  gameId: string | null;
  purpose: MediaPurpose;
  status: MediaStatus;
  declaredSha256: string;
  declaredThumbSha256: string | null;
  mime: string;
  bytes: number;
  /** The raw upload in the quarantine prefix. */
  bucketKey: string;
  multipartUploadId: string | null;
  partSize: number | null;
  /** Written by the media worker (SRV-07b), for example `{"main": "media/…"}`. */
  derivedKeys: Record<string, string> | null;
  committedAt: Temporal.Instant | null;
  createdAt: Temporal.Instant;
}

export type NewMedia = Omit<
  MediaRecord,
  "status" | "derivedKeys" | "committedAt"
>;

interface Row {
  id: string;
  owner_user_id: string;
  game_id: string | null;
  purpose: string;
  status: string;
  declared_sha256: string;
  declared_thumb_sha256: string | null;
  mime: string;
  bytes: number;
  bucket_key: string;
  multipart_upload_id: string | null;
  part_size: number | null;
  derived_keys_json: string | null;
  committed_at: string | null;
  created_at: string;
}

function fromRow(row: Row): MediaRecord {
  return {
    id: row.id,
    ownerUserId: row.owner_user_id,
    gameId: row.game_id,
    purpose: row.purpose as MediaPurpose,
    status: row.status as MediaStatus,
    declaredSha256: row.declared_sha256,
    declaredThumbSha256: row.declared_thumb_sha256,
    mime: row.mime,
    bytes: row.bytes,
    bucketKey: row.bucket_key,
    multipartUploadId: row.multipart_upload_id,
    partSize: row.part_size,
    derivedKeys: row.derived_keys_json === null
      ? null
      : JSON.parse(row.derived_keys_json) as Record<string, string>,
    committedAt: row.committed_at === null
      ? null
      : instantFromDb(row.committed_at),
    createdAt: instantFromDb(row.created_at),
  };
}

export class MediaStore {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  insert(media: NewMedia): void {
    this.#db.prepare(
      `INSERT INTO media_objects (id, owner_user_id, game_id, purpose, status,
         declared_sha256, declared_thumb_sha256, mime, bytes, bucket_key,
         multipart_upload_id, part_size, created_at)
       VALUES (?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      media.id,
      media.ownerUserId,
      media.gameId,
      media.purpose,
      media.declaredSha256,
      media.declaredThumbSha256,
      media.mime,
      media.bytes,
      media.bucketKey,
      media.multipartUploadId,
      media.partSize,
      instantToDb(media.createdAt),
    );
  }

  get(id: string): MediaRecord | undefined {
    const row = this.#db.prepare("SELECT * FROM media_objects WHERE id = ?")
      .get(id) as Row | undefined;
    return row === undefined ? undefined : fromRow(row);
  }

  /** `pending` becomes `uploading`. Other states stay as they are. */
  markUploading(id: string): void {
    this.#db.prepare(
      "UPDATE media_objects SET status = 'uploading' WHERE id = ? AND status = 'pending'",
    ).run(id);
  }

  markRejected(id: string): void {
    this.#db.prepare(
      "UPDATE media_objects SET status = 'rejected', multipart_upload_id = NULL WHERE id = ?",
    ).run(id);
  }

  /**
   * The file is in the bucket and matches its hash. Queues the processing job
   * in the same transaction.
   * TODO(SRV-07b): the worker claims `media.process` jobs.
   */
  markUploaded(id: string, now: Temporal.Instant): void {
    transaction(this.#db, () => {
      this.#db.prepare(
        "UPDATE media_objects SET status = 'uploaded', multipart_upload_id = NULL WHERE id = ?",
      ).run(id);
      this.#db.prepare(
        `INSERT INTO jobs (id, kind, payload, run_at)
         VALUES (?, 'media.process', ?, ?)`,
      ).run(
        `job_${crypto.randomUUID()}`,
        JSON.stringify({ mediaId: id }),
        instantToDb(now),
      );
    });
  }

  /** Records the receipt time of the intent that uses this media. Once only. */
  markCommitted(id: string, at: Temporal.Instant): void {
    this.#db.prepare(
      "UPDATE media_objects SET committed_at = ? WHERE id = ? AND committed_at IS NULL",
    ).run(instantToDb(at), id);
  }
}
