// The api's side of the media worker's HTTP interface (see `protocol.ts`).
import {
  type ProcessRequest,
  type ProcessResult,
  zProcessResult,
} from "./protocol.ts";

export class WorkerError extends Error {
  /** HTTP status, or 0 when there was no answer. */
  readonly status: number;
  /** The worker has no room now. Asking again later is not a failure. */
  readonly busy: boolean;

  constructor(message: string, status: number) {
    super(message);
    this.name = "WorkerError";
    this.status = status;
    this.busy = status === 503;
  }
}

export interface MediaWorker {
  process(request: ProcessRequest): Promise<ProcessResult>;
}

export class MediaWorkerClient implements MediaWorker {
  readonly #url: string;
  readonly #token: string;
  readonly #fetch: typeof fetch;
  readonly #timeout: Temporal.Duration;

  constructor(
    options: {
      url: string;
      token: string;
      fetchFn?: typeof fetch;
      /** Longest wait for an answer. Transcoding a long video takes minutes. */
      timeout?: Temporal.Duration;
    },
  ) {
    this.#url = options.url.replace(/\/+$/, "");
    this.#token = options.token;
    this.#fetch = options.fetchFn ?? fetch;
    this.#timeout = options.timeout ?? Temporal.Duration.from({ minutes: 12 });
  }

  /** Processing a file twice gives the same answer, so a retry is safe. */
  async process(request: ProcessRequest): Promise<ProcessResult> {
    let response: Response;
    try {
      response = await this.#fetch(`${this.#url}/v1/process`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${this.#token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify(request),
        signal: AbortSignal.timeout(this.#timeout.total("milliseconds")),
      });
    } catch {
      throw new WorkerError("worker.unreachable", 0);
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new WorkerError(
        `worker.status_${response.status}`,
        response.status,
      );
    }
    const parsed = zProcessResult.safeParse(await response.json());
    if (!parsed.success) throw new WorkerError("worker.bad_answer", 200);
    return parsed.data;
  }
}
