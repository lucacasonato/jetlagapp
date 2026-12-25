import {
  type BuildEvent,
  type BuildInputs,
  type BuildRequest,
  type BuildSummary,
  isTerminal,
  makeBuildRequest,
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

export interface MapBuildsOptions {
  client: Pick<PipelineClient, "submit" | "events">;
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

    const { status, created } = await this.#options.client.submit(request);
    this.#options.logger.info("map.build.submitted", {
      buildId: status.buildId,
      inputHash: status.inputHash,
      created,
    });
    // After a retry the pipeline keeps the first build id, so follow that one.
    const record: BuildRecord = {
      buildId: status.buildId,
      inputHash: status.inputHash,
      state: "running",
      events: [],
    };
    this.#records.set(record.buildId, record);
    this.#byHash.set(record.inputHash, record);
    this.#watchers.set(record.buildId, this.#watch(record, status.attempt));
    return record;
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
