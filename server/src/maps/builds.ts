import {
  type BuildEvent,
  type BuildInputs,
  type BuildRequest,
  type BuildSummary,
  isTerminal,
  makeBuildRequest,
  PERMANENT_FAILURES,
} from "@jetlag/maps-protocol";
import type { Logger } from "../log.ts";
import type { PipelineClient } from "./pipeline-client.ts";

export type BuildState = "running" | "succeeded" | "failed" | "lost";

export interface BuildRecord {
  buildId: string;
  inputHash: string;
  /** `lost`: the pipeline stopped answering before the build ended. */
  state: BuildState;
  events: BuildEvent[];
  result?: BuildSummary;
}

export type BuildListener = (record: BuildRecord, event: BuildEvent) => void;

/** The failure code of a failed build, from its last `job.failed` event. */
export function failureCode(record: BuildRecord): string | undefined {
  const failed = record.events.findLast((e) => e.type === "job.failed");
  return failed?.type === "job.failed" ? failed.code : undefined;
}

/**
 * Whether running the same inputs again cannot help (`PERMANENT_FAILURES`):
 * the build ends failed and is never submitted again for them; a changed
 * draft is new inputs. Nothing retries on its own.
 */
export function failedForGood(record: BuildRecord): boolean {
  const code = failureCode(record);
  return record.state === "failed" && code !== undefined &&
    PERMANENT_FAILURES.has(code);
}

export interface MapBuildsOptions {
  client:
    & Pick<PipelineClient, "submit" | "events">
    & Partial<Pick<PipelineClient, "status">>;
  logger: Logger;
  newId?: () => string;
  /** Wait between attempts to re-attach to the events stream. */
  retryDelay?: Temporal.Duration;
  maxReattach?: number;
}

/**
 * Runs map builds on the pipeline and follows their progress (05 §10.6.1).
 * Records live in memory. `onEvent` hands each event on, for the relay to the
 * author's editor (`MapAuthoring`).
 */
export class MapBuilds {
  readonly #options: MapBuildsOptions;
  readonly #records = new Map<string, BuildRecord>();
  readonly #byHash = new Map<string, BuildRecord>();
  readonly #watchers = new Map<string, Promise<void>>();
  readonly #listeners = new Set<BuildListener>();

  constructor(options: MapBuildsOptions) {
    this.#options = options;
  }

  /**
   * Submits a build. The same inputs return the build that exists, unless it
   * failed. `previousVersion` is the version this one replaces: the pipeline
   * then also publishes the pack delta from it (02 §7.4).
   */
  async start(
    inputs: BuildInputs,
    previousVersion?: BuildRequest["previousVersion"],
  ): Promise<BuildRecord> {
    const buildId =
      (this.#options.newId ?? (() => `mb_${crypto.randomUUID()}`))();
    const request = await makeBuildRequest(buildId, inputs, previousVersion);
    const known = this.#byHash.get(request.inputHash);
    if (known && known.state !== "failed" && known.state !== "lost") {
      return known;
    }
    // The same inputs fail the same way: no new attempt.
    if (known && failedForGood(known)) return known;

    const { status, created } = await this.#options.client.submit(request);
    this.#options.logger.info("map.build.submitted", {
      buildId: status.buildId,
      inputHash: status.inputHash,
      created,
    });
    // After a retry the pipeline keeps the first build id, so follow that one.
    return await this.#follow(status);
  }

  /**
   * Follows the pipeline's job from its status. The snapshot comes first: the
   * events it has sent so far (`lastSeq`) are read before the build is
   * shown, so an editor that reloads sees the step the build is at, never an
   * earlier one while the stream catches up; then the rest as it comes.
   */
  async #follow(
    status: {
      buildId: string;
      inputHash: string;
      attempt: number;
      lastSeq: number;
    },
  ): Promise<BuildRecord> {
    const record: BuildRecord = {
      buildId: status.buildId,
      inputHash: status.inputHash,
      state: "running",
      events: [],
    };
    this.#records.set(record.buildId, record);
    this.#byHash.set(record.inputHash, record);
    const caughtUp = Promise.withResolvers<void>();
    const stop = this.onEvent((r) => {
      if (r === record && record.events.length >= status.lastSeq) {
        caughtUp.resolve();
      }
    });
    const watcher = this.#watch(record, status.attempt);
    this.#watchers.set(record.buildId, watcher);
    if (status.lastSeq > 0) {
      await Promise.race([caughtUp.promise, watcher]);
    }
    stop();
    return record;
  }

  /**
   * Follows a build again after the api restarted, without running it again:
   * the pipeline's job for the inputs is re-attached in whatever state it is
   * (a failed one stays failed). Only a job the pipeline no longer has is
   * submitted, which is the same build, not a retry.
   */
  async resume(
    inputs: BuildInputs,
    previousVersion?: BuildRequest["previousVersion"],
  ): Promise<BuildRecord> {
    const buildId =
      (this.#options.newId ?? (() => `mb_${crypto.randomUUID()}`))();
    const request = await makeBuildRequest(buildId, inputs, previousVersion);
    const known = this.#byHash.get(request.inputHash);
    if (known !== undefined) return known;
    const status = await this.#options.client.status?.(request.inputHash);
    if (status === undefined || status === null) {
      return await this.start(inputs, previousVersion);
    }
    return await this.#follow(status);
  }

  /** Calls `listener` for every event of every build, after it was recorded. */
  onEvent(listener: BuildListener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  get(buildId: string): BuildRecord | undefined {
    return this.#records.get(buildId);
  }

  /** Resolves when the build has ended or was lost. For tests and shutdown. */
  async settled(buildId: string): Promise<void> {
    await this.#watchers.get(buildId);
  }

  /** `attempt` is the pipeline's attempt for this submission; ends of earlier attempts are history. */
  async #watch(record: BuildRecord, attempt: number): Promise<void> {
    const { client, logger } = this.#options;
    const maxReattach = this.#options.maxReattach ?? 5;
    const delay = (this.#options.retryDelay ??
      Temporal.Duration.from({ seconds: 1 })).total("milliseconds");
    let reattached = 0;
    while (true) {
      try {
        const last = record.events.at(-1)?.seq ?? 0;
        for await (const event of client.events(record.inputHash, last)) {
          record.events.push(event);
          for (const listener of this.#listeners) {
            try {
              listener(record, event);
            } catch {
              // A broken listener must not stop the build's follow-up.
            }
          }
          logger.info("map.build.event", {
            buildId: record.buildId,
            seq: event.seq,
            type: event.type,
            ...("step" in event ? { step: event.step } : {}),
            ...("code" in event ? { code: event.code } : {}),
          });
          if (isTerminal(event) && event.attempt >= attempt) {
            if (event.type === "job.succeeded") {
              record.state = "succeeded";
              record.result = event.result;
            } else record.state = "failed";
            return;
          }
        }
      } catch (error) {
        logger.warn("map.build.stream_error", {
          buildId: record.buildId,
          errorName: error instanceof Error ? error.name : "unknown",
          attempt: reattached,
        });
      }
      if (++reattached > maxReattach) {
        record.state = "lost";
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}
