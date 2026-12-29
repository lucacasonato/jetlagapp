import {
  type BuildEvent,
  type BuildRequest,
  JobStatus,
  parseEventLine,
  SubmitResponse,
} from "@jetlag/maps-protocol";

export class PipelineError extends Error {
  readonly status: number;
  constructor(what: string, status: number) {
    super(`${what}: ${status}`);
    this.name = "PipelineError";
    this.status = status;
  }
}

/** The api's side of the job protocol (`@jetlag/maps-protocol`). */
export class PipelineClient {
  readonly #url: string;
  readonly #token: string;
  readonly #fetch: typeof fetch;

  constructor(
    options: { url: string; token: string; fetchFn?: typeof fetch },
  ) {
    this.#url = options.url.replace(/\/+$/, "");
    this.#token = options.token;
    this.#fetch = options.fetchFn ?? fetch;
  }

  #headers(): Record<string, string> {
    return { authorization: `Bearer ${this.#token}` };
  }

  /** The pipeline's job for these inputs, or `null` when it has none. */
  async status(inputHash: string): Promise<JobStatus | null> {
    const response = await this.#fetch(`${this.#url}/v1/jobs/${inputHash}`, {
      headers: this.#headers(),
    });
    if (response.status === 404) {
      await response.body?.cancel();
      return null;
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new PipelineError("status", response.status);
    }
    return JobStatus.parse(await response.json());
  }

  /** Idempotent by `request.inputHash`: a repeat returns the existing job. */
  async submit(request: BuildRequest): Promise<SubmitResponse> {
    const response = await this.#fetch(`${this.#url}/v1/jobs`, {
      method: "POST",
      headers: { ...this.#headers(), "content-type": "application/json" },
      body: JSON.stringify(request),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new PipelineError("submit", response.status);
    }
    return SubmitResponse.parse(await response.json());
  }

  /**
   * Events after `after`, until the job ends or the connection drops. A drop
   * ends the iteration normally; the caller re-attaches with the last seq.
   */
  async *events(
    inputHash: string,
    after: number,
    signal?: AbortSignal,
  ): AsyncGenerator<BuildEvent> {
    const response = await this.#fetch(
      `${this.#url}/v1/jobs/${inputHash}/events?after=${after}`,
      { headers: this.#headers(), signal },
    );
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw new PipelineError("events", response.status);
    }
    const reader = response.body.pipeThrough(new TextDecoderStream())
      .getReader();
    let rest = "";
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        rest += value;
        let newline: number;
        while ((newline = rest.indexOf("\n")) >= 0) {
          const event = parseEventLine(rest.slice(0, newline));
          rest = rest.slice(newline + 1);
          if (event) yield event;
        }
      }
      const last = parseEventLine(rest);
      if (last) yield last;
    } finally {
      await reader.cancel().catch(() => {});
    }
  }
}
