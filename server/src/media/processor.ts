// Sends uploaded files to the media worker and records what comes back
// (05 §3.4 step 7). `markUploaded` queues a `media.process` job. The
// processor leases it, asks the worker to process the file and updates the
// row. A file that can't be processed after several tries is refused, so the
// client sees a final answer and can upload again.
import { mediaKindOf } from "@jetlag/api";
import type { Clock } from "@jetlag/time";
import { durationFromDb } from "../db/mod.ts";
import type { ObjectStorage } from "../drivers/s3.ts";
import type { Logger } from "../log.ts";
import type { JobQueue } from "./jobs.ts";
import { originalKey, thumbKey } from "./keys.ts";
import { PollLoop } from "./loop.ts";
import type { ProcessRequest } from "./protocol.ts";
import type { MediaRecord, MediaStore } from "./store.ts";
import { type MediaWorker, WorkerError } from "./worker-client.ts";

export const PROCESS_JOB = "media.process";

export interface MediaProcessorOptions {
  store: MediaStore;
  queue: JobQueue;
  worker: MediaWorker;
  /** Used to delete the raw upload of a file that is given up on. */
  storage: ObjectStorage;
  clock: Clock;
  logger?: Logger;
  /** Tries before a file is refused. */
  maxAttempts?: number;
  /** Wait after the first failed try. It doubles with each try. */
  retryDelay?: Temporal.Duration;
  /** Must be longer than the worker's longest job. */
  lease?: Temporal.Duration;
  /** Files processed at once. */
  concurrency?: number;
  idle?: Temporal.Duration;
  /** Called after a file became `ready`. SRV-11 sends `media.ready` from here. */
  onReady?: (media: MediaRecord) => void;
}

export class MediaProcessor {
  readonly #o: Required<
    Omit<MediaProcessorOptions, "logger" | "onReady">
  >;
  readonly #logger: Logger | undefined;
  readonly #onReady: ((media: MediaRecord) => void) | undefined;
  #loops: PollLoop[] = [];

  constructor(options: MediaProcessorOptions) {
    this.#o = {
      maxAttempts: 5,
      retryDelay: Temporal.Duration.from({ seconds: 15 }),
      lease: Temporal.Duration.from({ minutes: 15 }),
      concurrency: 2,
      idle: Temporal.Duration.from({ seconds: 2 }),
      ...options,
    };
    this.#logger = options.logger;
    this.#onReady = options.onReady;
  }

  start(): void {
    if (this.#loops.length > 0) return;
    this.#loops = Array.from(
      { length: this.#o.concurrency },
      () =>
        new PollLoop(() => this.runOnce(), {
          idle: this.#o.idle,
          onError: (error) =>
            this.#logger?.error("media.process_failed", {
              errorName: error instanceof Error ? error.name : "unknown",
            }),
        }),
    );
    for (const loop of this.#loops) loop.start();
  }

  async stop(): Promise<void> {
    await Promise.all(this.#loops.map((loop) => loop.stop()));
    this.#loops = [];
  }

  /** Takes one due job and finishes it. `false` when there was none. */
  async runOnce(): Promise<boolean> {
    const { store, queue, clock } = this.#o;
    const job = queue.claim([PROCESS_JOB], clock.now(), this.#o.lease);
    if (job === undefined) return false;

    const mediaId = (job.payload as { mediaId?: string }).mediaId;
    const record = mediaId === undefined ? undefined : store.get(mediaId);
    // Deleted or refused while the job waited, or done by an earlier try.
    if (
      record === undefined ||
      (record.status !== "uploaded" && record.status !== "processing")
    ) {
      queue.complete(job.id);
      return true;
    }
    const kind = mediaKindOf(record.mime);
    if (kind === undefined) {
      // The type was checked when the file was created, so this is a bad row.
      store.markRejected(record.id);
      queue.complete(job.id);
      return true;
    }
    store.markProcessing(record.id);

    try {
      const request = {
        mediaId: record.id,
        kind,
        mime: record.mime,
        bytes: record.bytes,
        sha256: record.declaredSha256,
        thumbSha256: record.declaredThumbSha256,
      };
      await this.#preview(record, request);
      const result = await this.#o.worker.process({
        ...request,
        step: "full",
      });
      if (result.outcome === "ready") {
        store.markReady(record.id, {
          mime: result.mime,
          bytes: result.bytes,
          width: result.width,
          height: result.height,
          duration: result.duration === null
            ? null
            : durationFromDb(result.duration),
          derivedKeys: result.derived,
        });
        const ready = store.get(record.id);
        if (ready !== undefined) this.#onReady?.(ready);
        this.#logger?.info("media.processed", {
          mediaId: record.id,
          outcome: "ready",
        });
      } else if (result.outcome === "rejected") {
        store.markRejected(record.id);
        this.#logger?.info("media.processed", {
          mediaId: record.id,
          outcome: "rejected",
          reason: result.reason,
        });
      } else {
        throw new WorkerError("worker.bad_answer", 200);
      }
      queue.complete(job.id);
    } catch (error) {
      await this.#failed(job.id, job.attempts, record, error);
    }
    return true;
  }

  /**
   * The early preview: the client's thumb, re-encoded without metadata, so
   * that others see something before the full files exist. It is only a
   * nicety. A failure here does not stop the full step.
   */
  async #preview(
    record: MediaRecord,
    request: Omit<ProcessRequest, "step">,
  ): Promise<void> {
    if (
      record.declaredThumbSha256 === null ||
      record.derivedKeys?.preview !== undefined
    ) return;
    try {
      const result = await this.#o.worker.process({
        ...request,
        step: "preview",
      });
      if (result.outcome === "preview") {
        this.#o.store.addDerived(record.id, result.derived);
      }
    } catch (error) {
      this.#logger?.warn("media.process_failed", {
        mediaId: record.id,
        errorName: error instanceof Error ? error.name : "unknown",
        willRetry: true,
      });
    }
  }

  async #failed(
    jobId: string,
    attempts: number,
    record: MediaRecord,
    error: unknown,
  ): Promise<void> {
    const { queue, clock } = this.#o;
    const errorName = error instanceof Error ? error.name : "unknown";
    if (error instanceof WorkerError && error.busy) {
      // The worker has no room. That's not the file's fault.
      queue.retry(
        jobId,
        clock.now().add({ seconds: 5 }),
        "worker.busy",
        { countAttempt: false },
      );
      return;
    }
    const message = error instanceof Error ? error.message : "unknown";
    const willRetry = attempts < this.#o.maxAttempts;
    this.#logger?.warn("media.process_failed", {
      mediaId: record.id,
      errorName,
      attempt: attempts,
      willRetry,
    });
    if (willRetry) {
      const delay = this.#o.retryDelay.total("seconds") * 2 ** (attempts - 1);
      queue.retry(
        jobId,
        clock.now().add({ seconds: delay }),
        message.slice(0, 200),
      );
      return;
    }
    this.#o.store.markRejected(record.id);
    await this.#o.storage.delete(originalKey(record.id)).catch(() => {});
    await this.#o.storage.delete(thumbKey(record.id)).catch(() => {});
    queue.complete(jobId);
  }
}
