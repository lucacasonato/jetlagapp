// Playing voice messages (03 §6.2). One message plays at a time. The player
// lives outside the feed list, so a message keeps playing while the list
// scrolls and its row leaves the screen. It asks for the file's address when a
// message is pressed (the addresses are short-lived), and tells the screen
// when a message was played for the first time, for the "played" marker.
import type { Playing } from "./feed-model.ts";

/** The part of an `HTMLAudioElement` the player uses. */
export interface AudioLike {
  src: string;
  currentTime: number;
  playbackRate: number;
  readonly duration: number;
  play(): Promise<void>;
  pause(): void;
  addEventListener(
    type: "timeupdate" | "ended" | "pause" | "error",
    listener: () => void,
  ): void;
}

export interface VoicePlayerOptions {
  audio(): AudioLike;
  /** The address of a voice file, or `undefined` when there is none. */
  resolve(mediaId: string): Promise<string | undefined>;
  /** First play of a message by this member. */
  onPlayed(messageId: string): void;
}

type Listener = () => void;

const seconds = (value: number) =>
  Temporal.Duration.from({
    milliseconds: Math.max(0, Math.round(value * 1000)),
  });

export class VoicePlayer {
  readonly #o: VoicePlayerOptions;
  readonly #listeners = new Set<Listener>();
  #audio: AudioLike | undefined;
  #playing: Playing | undefined;
  #loaded: string | undefined;
  #rate: 1 | 1.5 | 2 = 1;
  /** Positions of messages that were paused, so pressing play resumes. */
  readonly #positions = new Map<string, Temporal.Duration>();
  readonly #played = new Set<string>();
  /** Which press is current: an older one that resolves late is dropped. */
  #press = 0;

  constructor(options: VoicePlayerOptions) {
    this.#o = options;
  }

  state(): Playing | undefined {
    return this.#playing;
  }

  onChange(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #changed(): void {
    for (const listener of [...this.#listeners]) listener();
  }

  #element(): AudioLike {
    if (this.#audio !== undefined) return this.#audio;
    const audio = this.#o.audio();
    audio.addEventListener("timeupdate", () => {
      if (this.#playing?.state !== "playing") return;
      this.#playing = {
        ...this.#playing,
        position: seconds(audio.currentTime),
      };
      this.#changed();
    });
    audio.addEventListener("ended", () => {
      if (this.#playing === undefined) return;
      this.#positions.delete(this.#playing.messageId);
      this.#playing = undefined;
      this.#changed();
    });
    audio.addEventListener("error", () => {
      this.#playing = undefined;
      this.#loaded = undefined;
      this.#changed();
    });
    this.#audio = audio;
    return audio;
  }

  async play(messageId: string, mediaId: string): Promise<void> {
    const press = ++this.#press;
    const audio = this.#element();
    if (this.#playing !== undefined && this.#playing.messageId !== messageId) {
      this.#positions.set(this.#playing.messageId, this.#playing.position);
      audio.pause();
    }
    const from = this.#positions.get(messageId) ??
      seconds(0);
    this.#playing = {
      messageId,
      state: "paused",
      position: from,
      rate: this.#rate,
    };
    this.#changed();
    if (this.#loaded !== mediaId) {
      const src = await this.#o.resolve(mediaId);
      if (press !== this.#press) return;
      if (src === undefined) {
        this.#playing = undefined;
        this.#changed();
        return;
      }
      audio.src = src;
      this.#loaded = mediaId;
    }
    audio.playbackRate = this.#rate;
    audio.currentTime = from.total({ unit: "seconds" });
    try {
      await audio.play();
    } catch {
      if (press === this.#press) {
        this.#playing = undefined;
        this.#changed();
      }
      return;
    }
    if (press !== this.#press) return;
    this.#playing = {
      messageId,
      state: "playing",
      position: from,
      rate: this.#rate,
    };
    if (!this.#played.has(messageId)) {
      this.#played.add(messageId);
      this.#o.onPlayed(messageId);
    }
    this.#changed();
  }

  pause(): void {
    const playing = this.#playing;
    if (playing === undefined) return;
    this.#press++;
    this.#audio?.pause();
    const position = this.#audio === undefined
      ? playing.position
      : seconds(this.#audio.currentTime);
    this.#positions.set(playing.messageId, position);
    this.#playing = { ...playing, state: "paused", position };
    this.#changed();
  }

  seek(messageId: string, position: Temporal.Duration): void {
    this.#positions.set(messageId, position);
    if (this.#playing?.messageId !== messageId) return;
    if (this.#audio !== undefined) {
      this.#audio.currentTime = position.total({ unit: "seconds" });
    }
    this.#playing = { ...this.#playing, position };
    this.#changed();
  }

  setRate(rate: 1 | 1.5 | 2): void {
    this.#rate = rate;
    if (this.#audio !== undefined) this.#audio.playbackRate = rate;
    if (this.#playing !== undefined) {
      this.#playing = { ...this.#playing, rate };
    }
    this.#changed();
  }

  /** Stops and lets go of the file, when the feed closes. */
  dispose(): void {
    this.#press++;
    this.#audio?.pause();
    this.#playing = undefined;
    this.#listeners.clear();
  }
}
