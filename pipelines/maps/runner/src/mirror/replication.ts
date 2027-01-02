// The daily replication diffs of planet.openstreetmap.org (02 §2.2.1):
// `{base}/state.txt` names the newest sequence, `{base}/AAA/BBB/CCC.osc.gz`
// is the change of sequence AAABBBCCC and `.state.txt` beside it says when
// the data was valid after it. Diff N holds the changes after the timestamp
// of N - 1, up to its own.
//
// One request at a time, a User-Agent that names us, and backoff on errors,
// as the OSMF asks of automated clients.
import { USER_AGENT } from "../sources.ts";

export interface ReplicationState {
  sequence: number;
  timestamp: Temporal.Instant;
}

/** Parses a `state.txt` (Java properties: `\:` escapes the colons). */
export function parseState(text: string): ReplicationState {
  const values = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith("#") || !line.includes("=")) continue;
    const eq = line.indexOf("=");
    values.set(
      line.slice(0, eq).trim(),
      line.slice(eq + 1).trim().replaceAll("\\", ""),
    );
  }
  const seq = values.get("sequenceNumber");
  const ts = values.get("timestamp");
  if (seq === undefined || !/^\d+$/.test(seq) || ts === undefined) {
    throw new Error("state.txt without sequenceNumber and timestamp");
  }
  return {
    sequence: Number(seq),
    timestamp: Temporal.Instant.from(ts),
  };
}

/** `5224` to `000/005/224`. */
export function sequencePath(sequence: number): string {
  if (!Number.isInteger(sequence) || sequence < 0 || sequence > 999_999_999) {
    throw new Error(`bad sequence ${sequence}`);
  }
  const s = String(sequence).padStart(9, "0");
  return `${s.slice(0, 3)}/${s.slice(3, 6)}/${s.slice(6)}`;
}

/**
 * The sequences to apply to a planet at `from` to bring it to `to`, in
 * batches of at most `batch` (one `apply-changes` each: the changes of a
 * batch are held in memory).
 */
export function catchUp(
  from: number,
  to: number,
  batch: number,
): number[][] {
  const out: number[][] = [];
  for (let s = from + 1; s <= to; s += batch) {
    const end = Math.min(to, s + batch - 1);
    out.push(Array.from({ length: end - s + 1 }, (_, i) => s + i));
  }
  return out;
}

export class ReplicationError extends Error {
  readonly status: number;
  constructor(message: string, status: number, options?: ErrorOptions) {
    super(message, options);
    this.name = "ReplicationError";
    this.status = status;
  }
}

export interface ClientOptions {
  /** `https://planet.openstreetmap.org/replication/day`, or a directory (tests). */
  base: string;
  fetchFn?: typeof fetch;
  /** Waits between tries. Tests pass one that does not wait. */
  sleep?: (ms: number) => Promise<void>;
  /** Tries per request. Default 6: 5 s, 10 s, 20 s ... up to 5 min apart. */
  tries?: number;
}

/**
 * Reads the replication files, one request at a time. Server errors, rate
 * limits and network errors are retried with exponential backoff (and
 * `Retry-After` when the server says); a 404 is final.
 */
export class ReplicationClient {
  readonly #base: string;
  readonly #fetch: typeof fetch;
  readonly #sleep: (ms: number) => Promise<void>;
  readonly #tries: number;
  /** One request at a time, whoever asks. */
  #queue: Promise<unknown> = Promise.resolve();

  constructor(options: ClientOptions) {
    this.#base = options.base.replace(/\/+$/, "");
    this.#fetch = options.fetchFn ?? fetch;
    this.#sleep = options.sleep ??
      ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.#tries = options.tries ?? 6;
  }

  #serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.#queue.then(fn, fn);
    this.#queue = run.catch(() => {});
    return run;
  }

  async #get(path: string): Promise<Response> {
    if (this.#base.startsWith("/")) {
      try {
        const bytes = await Deno.readFile(`${this.#base}/${path}`);
        return new Response(bytes);
      } catch (error) {
        if (error instanceof Deno.errors.NotFound) {
          throw new ReplicationError(`${path}: 404`, 404);
        }
        throw error;
      }
    }
    const url = `${this.#base}/${path}`;
    let wait = 5_000;
    for (let attempt = 1;; attempt++) {
      let response: Response | undefined;
      let error: unknown;
      try {
        response = await this.#fetch(url, {
          headers: { "user-agent": USER_AGENT },
        });
      } catch (e) {
        error = e;
      }
      if (response?.ok) return response;
      const status = response?.status ?? 0;
      await response?.body?.cancel();
      if (status === 404 || (status >= 400 && status < 500 && status !== 429)) {
        throw new ReplicationError(`${path}: ${status}`, status);
      }
      if (attempt >= this.#tries) {
        throw new ReplicationError(`${path}: ${status || "network"}`, status, {
          cause: error,
        });
      }
      const after = Number(response?.headers.get("retry-after"));
      await this.#sleep(
        Number.isFinite(after) && after > 0
          ? Math.min(after * 1000, 15 * 60_000)
          : wait,
      );
      wait = Math.min(wait * 2, 5 * 60_000);
    }
  }

  /** The newest state. */
  latest(): Promise<ReplicationState> {
    return this.#serial(async () =>
      parseState(await (await this.#get("state.txt")).text())
    );
  }

  /** The state after sequence `sequence`. */
  state(sequence: number): Promise<ReplicationState> {
    return this.#serial(async () =>
      parseState(
        await (await this.#get(`${sequencePath(sequence)}.state.txt`)).text(),
      )
    );
  }

  /** Writes the change of `sequence` (gzipped OsmChange) to `path`. */
  download(sequence: number, path: string): Promise<number> {
    return this.#serial(async () => {
      const response = await this.#get(`${sequencePath(sequence)}.osc.gz`);
      const file = await Deno.open(path, {
        write: true,
        create: true,
        truncate: true,
      });
      let bytes = 0;
      await response.body!.pipeThrough(
        new TransformStream<Uint8Array, Uint8Array>({
          transform(chunk, controller) {
            bytes += chunk.byteLength;
            controller.enqueue(chunk);
          },
        }),
      ).pipeTo(file.writable);
      return bytes;
    });
  }

  /**
   * The newest sequence whose state is not after `at`: a planet valid at
   * `at` needs the diffs after it. The sequences are a day apart, so the
   * first guess is counted back from the newest and then corrected.
   */
  async sequenceAt(at: Temporal.Instant): Promise<ReplicationState> {
    const latest = await this.latest();
    if (Temporal.Instant.compare(latest.timestamp, at) <= 0) return latest;
    const days = Math.floor(
      latest.timestamp.since(at).total({ unit: "hours" }) / 24,
    );
    let guess = await this.state(Math.max(0, latest.sequence - days));
    while (Temporal.Instant.compare(guess.timestamp, at) > 0) {
      if (guess.sequence === 0) {
        throw new ReplicationError("no state before the planet", 404);
      }
      guess = await this.state(guess.sequence - 1);
    }
    while (guess.sequence < latest.sequence) {
      const next = await this.state(guess.sequence + 1);
      if (Temporal.Instant.compare(next.timestamp, at) > 0) break;
      guess = next;
    }
    return guess;
  }
}
