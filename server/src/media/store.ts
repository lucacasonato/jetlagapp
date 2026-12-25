// `media_objects` rows (05 §3.3) and the processing job that follows an upload.
import type { MediaPurpose, MediaStatus } from "@jetlag/api";
import type { DatabaseSync } from "node:sqlite";
import {
  durationFromDb,
  durationToDb,
  instantFromDb,
  instantToDb,
  transaction,
} from "../db/mod.ts";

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
  /** What the media worker made, for example `{"main": "media/…"}`. */
  derivedKeys: Record<string, string> | null;
  /** Size of the processed picture or video. */
  width: number | null;
  height: number | null;
  /** Length of a video or voice message. */
  duration: Temporal.Duration | null;
  committedAt: Temporal.Instant | null;
  createdAt: Temporal.Instant;
  /** When the retention job deletes the files. Null: not scheduled. */
  deleteAfter: Temporal.Instant | null;
}

export type NewMedia = Omit<
  MediaRecord,
  | "status"
  | "derivedKeys"
  | "width"
  | "height"
  | "duration"
  | "committedAt"
  | "deleteAfter"
>;

/** What the worker found out about a file it processed. */
export interface ProcessedMedia {
  mime: string;
  bytes: number;
  width: number | null;
  height: number | null;
  duration: Temporal.Duration | null;
  derivedKeys: Record<string, string>;
}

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
  width: number | null;
  height: number | null;
  duration: string | null;
  derived_keys_json: string | null;
  committed_at: string | null;
  created_at: string;
  delete_after: string | null;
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
    width: row.width,
    height: row.height,
    duration: row.duration === null ? null : durationFromDb(row.duration),
    committedAt: row.committed_at === null
      ? null
      : instantFromDb(row.committed_at),
    createdAt: instantFromDb(row.created_at),
    deleteAfter: row.delete_after === null
      ? null
      : instantFromDb(row.delete_after),
  };
}

/** Game files are deleted this long after the game ended (05 §13). */
export const GAME_MEDIA_RETENTION: Temporal.Duration = Temporal.Duration.from({
  hours: 30 * 24,
});

export class MediaStore {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  insert(media: NewMedia): void {
    // A file added after the game ended gets the same deadline as the rest.
    const ended = media.gameId === null ? undefined : this.#db.prepare(
      "SELECT ended_at FROM games WHERE id = ?",
    ).get(media.gameId) as { ended_at: string | null } | undefined;
    const endedAt = ended?.ended_at ?? null;
    const deleteAfter = endedAt === null ? null : instantToDb(
      instantFromDb(endedAt).add(GAME_MEDIA_RETENTION),
    );
    this.#db.prepare(
      `INSERT INTO media_objects (id, owner_user_id, game_id, purpose, status,
         declared_sha256, declared_thumb_sha256, mime, bytes, bucket_key,
         multipart_upload_id, part_size, created_at, delete_after)
       VALUES (?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
      deleteAfter,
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
   * in the same transaction. The media processor claims it.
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

  /** The worker has started on the file. `uploaded` becomes `processing`. */
  markProcessing(id: string): void {
    this.#db.prepare(
      "UPDATE media_objects SET status = 'processing' WHERE id = ? AND status = 'uploaded'",
    ).run(id);
  }

  /**
   * Adds worker-made files to the row, such as the early preview, without
   * changing its status.
   */
  addDerived(id: string, keys: Record<string, string>): void {
    transaction(this.#db, () => {
      const current = this.get(id);
      if (current === undefined || current.status === "deleted") return;
      this.#db.prepare(
        "UPDATE media_objects SET derived_keys_json = ? WHERE id = ?",
      ).run(JSON.stringify({ ...current.derivedKeys, ...keys }), id);
    });
  }

  /** Records the processed file and makes it available. */
  markReady(id: string, media: ProcessedMedia): void {
    // Keeps what `addDerived` stored before.
    const derived = { ...this.get(id)?.derivedKeys, ...media.derivedKeys };
    this.#db.prepare(
      `UPDATE media_objects
       SET status = 'ready', mime = ?, bytes = ?, width = ?, height = ?,
         duration = ?, derived_keys_json = ?
       WHERE id = ? AND status IN ('uploaded', 'processing', 'ready')`,
    ).run(
      media.mime,
      media.bytes,
      media.width,
      media.height,
      media.duration === null ? null : durationToDb(media.duration),
      JSON.stringify(derived),
      id,
    );
  }

  /** When the retention job deletes this file. */
  setDeleteAfter(id: string, at: Temporal.Instant): void {
    this.#db.prepare(
      "UPDATE media_objects SET delete_after = ? WHERE id = ?",
    ).run(instantToDb(at), id);
  }

  /** Same deadline for every file of a game, such as after the game ended. */
  setDeleteAfterForGame(gameId: string, at: Temporal.Instant): void {
    this.#db.prepare(
      "UPDATE media_objects SET delete_after = ? WHERE game_id = ? AND status != 'deleted'",
    ).run(instantToDb(at), gameId);
  }

  /** Files whose deadline has passed and that are not yet deleted. */
  dueForDeletion(now: Temporal.Instant, limit: number): string[] {
    const rows = this.#db.prepare(
      `SELECT id FROM media_objects
       WHERE delete_after IS NOT NULL AND delete_after <= ? AND status != 'deleted'
       ORDER BY delete_after LIMIT ?`,
    ).all(instantToDb(now), limit) as { id: string }[];
    return rows.map((r) => r.id);
  }

  /** The files are gone from the bucket. The row stays as a record. */
  markDeleted(id: string): void {
    this.#db.prepare(
      `UPDATE media_objects
       SET status = 'deleted', multipart_upload_id = NULL, derived_keys_json = NULL
       WHERE id = ?`,
    ).run(id);
  }
}
