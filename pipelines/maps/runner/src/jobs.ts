import type {
  BuildEvent,
  BuildEventBody,
  BuildRequest,
  BuildSummary,
  JobState,
  JobStatus,
} from "@jetlag/maps-protocol";
import { PERMANENT_FAILURES } from "@jetlag/maps-protocol";
import { BuildFailure, StepFailure } from "./errors.ts";
import type { Logger } from "./log.ts";

/** Runs one build and reports through `emit`. `runBuild` in production. */
export type BuildRunner = (
  request: BuildRequest,
  emit: (body: BuildEventBody) => void,
) => Promise<BuildSummary>;

interface Job {
  request: BuildRequest;
  state: JobState;
  attempt: number;
  events: BuildEvent[];
  result?: BuildSummary;
  /** Why the last attempt failed. */
  failure?: string;
  /** Wakes the streams that wait for the next event. */
  waiters: Set<() => void>;
}

export interface JobManagerOptions {
  run: BuildRunner;
  now: () => Temporal.Instant;
  logger: Logger;
  concurrency: number;
}

/**
 * Queue of builds. A job is identified by its input hash: submitting the same
 * inputs again returns the job that exists, so the api can retry a request
 * safely. A failed job is run again when it is submitted again (the retry
 * button); its events continue the numbering. A job that failed for good
 * (`PERMANENT_FAILURES`: the same inputs would fail again) is never run
 * again: submitting it returns it, failed.
 */
export class JobManager {
  readonly #jobs = new Map<string, Job>();
  readonly #queue: Job[] = [];
  readonly #options: JobManagerOptions;
  #running = 0;
  #draining = false;

  constructor(options: JobManagerOptions) {
    this.#options = options;
  }

  submit(request: BuildRequest): { status: JobStatus; created: boolean } {
    if (this.#draining) throw new DrainingError();
    const existing = this.#jobs.get(request.inputHash);
    if (
      existing &&
      (existing.state !== "failed" ||
        PERMANENT_FAILURES.has(existing.failure ?? ""))
    ) {
      return { status: this.#status(existing), created: false };
    }
    const job: Job = existing ?? {
      request,
      state: "queued",
      attempt: 0,
      events: [],
      waiters: new Set(),
    };
    // A retry keeps the first request's build id, so one stream stays one build.
    job.attempt++;
    job.state = "queued";
    delete job.result;
    delete job.failure;
    this.#jobs.set(request.inputHash, job);
    this.#emit(job, { type: "job.queued" });
    this.#queue.push(job);
    queueMicrotask(() => this.#pump());
    return { status: this.#status(job), created: true };
  }

  status(inputHash: string): JobStatus | null {
    const job = this.#jobs.get(inputHash);
    return job ? this.#status(job) : null;
  }

  /**
   * Events after `after`, then new ones until the job ends. Yields `null`
   * every `keepAlive` while nothing happens, so the connection stays open.
   */
  async *events(
    inputHash: string,
    after: number,
    options: { signal?: AbortSignal; keepAlive?: Temporal.Duration } = {},
  ): AsyncGenerator<BuildEvent | null> {
    const job = this.#jobs.get(inputHash);
    if (!job) return;
    const keepAliveMs = (options.keepAlive ??
      Temporal.Duration.from({ seconds: 15 })).total("milliseconds");
    let next = after;
    while (!options.signal?.aborted) {
      while (next < job.events.length) {
        const event = job.events[next++]!;
        yield event;
        // The end of an earlier attempt doesn't end the stream of a retry.
        if (isEnd(event) && event.attempt === job.attempt) return;
      }
      if (job.state === "succeeded" || job.state === "failed") return;
      const woke = await new Promise<boolean>((resolve) => {
        const done = (value: boolean) => {
          clearTimeout(timer);
          job.waiters.delete(wake);
          options.signal?.removeEventListener("abort", abort);
          resolve(value);
        };
        const wake = () => done(true);
        const abort = () => done(false);
        const timer = setTimeout(() => done(false), keepAliveMs);
        job.waiters.add(wake);
        options.signal?.addEventListener("abort", abort, { once: true });
      });
      if (!woke && !options.signal?.aborted) yield null;
    }
  }

  /** Stops accepting jobs and resolves when the running ones are done. */
  async drain(): Promise<void> {
    this.#draining = true;
    while (this.#running > 0 || this.#queue.length > 0) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  get draining(): boolean {
    return this.#draining;
  }

  get running(): number {
    return this.#running;
  }

  #status(job: Job): JobStatus {
    return {
      inputHash: job.request.inputHash,
      buildId: job.request.buildId,
      state: job.state,
      attempt: job.attempt,
      lastSeq: job.events.length,
      ...(job.result ? { result: job.result } : {}),
    };
  }

  #emit(job: Job, body: BuildEventBody): void {
    job.events.push({
      ...body,
      seq: job.events.length + 1,
      at: this.#options.now().toString(),
      buildId: job.request.buildId,
      inputHash: job.request.inputHash,
      attempt: job.attempt,
    } as BuildEvent);
    for (const wake of [...job.waiters]) wake();
  }

  #pump(): void {
    while (
      this.#running < this.#options.concurrency && this.#queue.length > 0
    ) {
      const job = this.#queue.shift()!;
      this.#running++;
      this.#execute(job).finally(() => {
        this.#running--;
        this.#pump();
      });
    }
  }

  async #execute(job: Job): Promise<void> {
    const { logger } = this.#options;
    job.state = "running";
    const hash = job.request.inputHash.slice(0, 12);
    logger.info("job.started", { inputHash: hash, attempt: job.attempt });
    try {
      const result = await this.#options.run(
        job.request,
        (body) => this.#emit(job, body),
      );
      job.result = result;
      job.state = "succeeded";
      this.#emit(job, { type: "job.succeeded", result });
      logger.info("job.succeeded", {
        inputHash: hash,
        cached: result.cached,
      });
    } catch (error) {
      const logId = crypto.randomUUID();
      const failure = error instanceof StepFailure ? error : new StepFailure(
        "snapshot",
        new BuildFailure("internal", {}, { cause: error }),
      );
      job.state = "failed";
      job.failure = failure.failure.code;
      this.#emit(job, {
        type: "job.failed",
        step: failure.step,
        code: failure.failure.code,
        params: failure.failure.params,
        logId,
      });
      logger.error("job.failed", {
        inputHash: hash,
        logId,
        step: failure.step,
        code: failure.failure.code,
        cause: describe(failure.failure.cause ?? failure.failure),
      });
    }
  }
}

export class DrainingError extends Error {
  constructor() {
    super("pipeline is shutting down");
    this.name = "DrainingError";
  }
}

function isEnd(event: BuildEvent): boolean {
  return event.type === "job.succeeded" || event.type === "job.failed";
}

/** Error name and message. Tool errors carry stderr lines; file paths are fine, coordinates aren't printed. */
function describe(error: unknown): string {
  if (error instanceof Error) {
    const tail = "stderrTail" in error ? ` | ${String(error.stderrTail)}` : "";
    return `${error.name}: ${error.message}${tail}`.slice(0, 600);
  }
  return String(error).slice(0, 600);
}
