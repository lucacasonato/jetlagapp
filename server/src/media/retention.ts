// Retention (05 §3.4): files are deleted once `delete_after` has passed. The
// deadline of game media is the end of the game plus 30 days, set when the
// game ends. Avatars and account deletion call `purge` directly.
//
// A purge removes the raw upload, the client's preview and every file the
// worker can have written, whether or not the row lists it. The row stays
// with status `deleted`. Running it again does nothing.
import type { Clock } from "@jetlag/time";
import type { ObjectStorage } from "../drivers/s3.ts";
import type { Logger } from "../log.ts";
import { allDerivedKeys, originalKey, thumbKey } from "./keys.ts";
import { PollLoop } from "./loop.ts";
import type { MediaStore } from "./store.ts";

export interface MediaRetentionOptions {
  store: MediaStore;
  storage: ObjectStorage;
  clock: Clock;
  logger?: Logger;
  /** Files deleted per sweep. */
  batch?: number;
  /** Time between sweeps. */
  every?: Temporal.Duration;
}

export class MediaRetention {
  readonly #store: MediaStore;
  readonly #storage: ObjectStorage;
  readonly #clock: Clock;
  readonly #logger: Logger | undefined;
  readonly #batch: number;
  readonly #every: Temporal.Duration;
  #loop: PollLoop | undefined;

  constructor(options: MediaRetentionOptions) {
    this.#store = options.store;
    this.#storage = options.storage;
    this.#clock = options.clock;
    this.#logger = options.logger;
    this.#batch = options.batch ?? 100;
    this.#every = options.every ?? Temporal.Duration.from({ minutes: 10 });
  }

  start(): void {
    if (this.#loop !== undefined) return;
    this.#loop = new PollLoop(
      async () => (await this.purgeDue()) >= this.#batch,
      {
        idle: this.#every,
        onError: (error) =>
          this.#logger?.error("media.purge_failed", {
            errorName: error instanceof Error ? error.name : "unknown",
          }),
      },
    );
    this.#loop.start();
  }

  async stop(): Promise<void> {
    await this.#loop?.stop();
    this.#loop = undefined;
  }

  /** Deletes the files whose deadline has passed. Returns how many it did. */
  async purgeDue(): Promise<number> {
    const due = this.#store.dueForDeletion(this.#clock.now(), this.#batch);
    let purged = 0;
    for (const id of due) {
      try {
        if (await this.purge(id)) purged++;
      } catch (error) {
        // The row stays due, so the next sweep tries again.
        this.#logger?.warn("media.purge_failed", {
          mediaId: id,
          errorName: error instanceof Error ? error.name : "unknown",
        });
      }
    }
    return purged;
  }

  /** Deletes all files of one media row. `false` if it was deleted already. */
  async purge(id: string): Promise<boolean> {
    const record = this.#store.get(id);
    if (record === undefined || record.status === "deleted") return false;
    const storage = this.#storage;
    if (record.multipartUploadId !== null) {
      await storage.abortMultipartUpload(
        record.bucketKey,
        record.multipartUploadId,
      );
    }
    // The row is marked last. A failure in between leaves it due.
    const keys = new Set([
      originalKey(id),
      thumbKey(id),
      record.bucketKey,
      ...allDerivedKeys(id),
      ...Object.values(record.derivedKeys ?? {}),
    ]);
    for (const key of keys) await storage.delete(key);
    this.#store.markDeleted(id);
    this.#logger?.info("media.purged", { mediaId: id });
    return true;
  }
}
