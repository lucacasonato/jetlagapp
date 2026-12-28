// The uploads of a game's photo answers. They outlive the question page: the
// hider may leave it while the picture goes up, and a failure retries with
// fresh URLs until the server has the file or the game is closed
// (03 §5.6, §9.6). Views get the state through the detail controller.
import { type Api, backoffDelay, systemRandom } from "@jetlag/client";
import {
  type CreatedPhoto,
  type PreparedPhoto,
  releasePhoto,
  resumePhoto,
  uploadPhoto,
} from "./photo.ts";

export type UploadState =
  | { readonly kind: "uploading"; readonly percent: number }
  | { readonly kind: "retrying" }
  | { readonly kind: "done" };

interface Entry {
  state: UploadState;
  photo: PreparedPhoto;
}

type Listener = () => void;

/**
 * Waits before the next try: from 2 s, doubling up to 30 s, jittered so that
 * a bucket that refuses (CORS, a full disk) is not asked in lockstep. An
 * answer is never given up: its deadline is the hider's to watch.
 */
const RETRY_BACKOFF = {
  base: Temporal.Duration.from({ seconds: 2 }),
  cap: Temporal.Duration.from({ seconds: 30 }),
};

export class PhotoUploads {
  readonly #api: Pick<Api, "media">;
  readonly #entries = new Map<string, Entry>();
  readonly #listeners = new Set<Listener>();
  readonly #abort = new AbortController();

  constructor(api: Pick<Api, "media">) {
    this.#api = api;
  }

  onChange(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** The state of the upload for a question, if this device has one. */
  state(questionId: string): UploadState | undefined {
    return this.#entries.get(questionId)?.state;
  }

  /** The picture on this device, for the hider's own view while it goes up. */
  previewUrl(questionId: string): string | undefined {
    return this.#entries.get(questionId)?.photo.previewUrl;
  }

  /** Starts the upload of a photo whose hash is committed. */
  start(
    questionId: string,
    created: CreatedPhoto,
    photo: PreparedPhoto,
  ): void {
    this.#entries.set(questionId, {
      state: { kind: "uploading", percent: 0 },
      photo,
    });
    this.#changed();
    void this.#run(questionId, created, photo);
  }

  stop(): void {
    this.#abort.abort();
    for (const entry of this.#entries.values()) releasePhoto(entry.photo);
    this.#entries.clear();
    this.#listeners.clear();
  }

  async #run(
    questionId: string,
    first: CreatedPhoto,
    photo: PreparedPhoto,
  ): Promise<void> {
    let created = first;
    for (let attempt = 0; !this.#abort.signal.aborted; attempt++) {
      try {
        await uploadPhoto(
          this.#api,
          created,
          photo,
          (fraction) =>
            this.#set(questionId, {
              kind: "uploading",
              percent: Math.round(fraction * 100),
            }),
          this.#abort.signal,
        );
        this.#set(questionId, { kind: "done" });
        return;
      } catch (error) {
        if (this.#abort.signal.aborted) return;
        console.error(error);
        this.#set(questionId, { kind: "retrying" });
        const wait = backoffDelay(RETRY_BACKOFF, attempt, systemRandom)
          .total({ unit: "milliseconds" });
        await new Promise((resolve) => setTimeout(resolve, wait));
        try {
          created = await resumePhoto(this.#api, created);
        } catch (resumeError) {
          // Offline still: the next round asks again.
          console.error(resumeError);
        }
      }
    }
  }

  #set(questionId: string, state: UploadState): void {
    const entry = this.#entries.get(questionId);
    if (entry === undefined) return;
    entry.state = state;
    this.#changed();
  }

  #changed(): void {
    for (const listener of [...this.#listeners]) listener();
  }
}
