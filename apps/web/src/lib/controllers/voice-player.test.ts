import { expect, test } from "vitest";
import { type AudioLike, VoicePlayer } from "./voice-player.ts";

class FakeAudio implements AudioLike {
  src = "";
  currentTime = 0;
  playbackRate = 1;
  duration = 60;
  paused = true;
  readonly #listeners = new Map<string, (() => void)[]>();
  play(): Promise<void> {
    this.paused = false;
    return Promise.resolve();
  }
  pause(): void {
    this.paused = true;
  }
  addEventListener(type: string, listener: () => void): void {
    this.#listeners.set(type, [...this.#listeners.get(type) ?? [], listener]);
  }
  emit(type: string): void {
    for (const listener of this.#listeners.get(type) ?? []) listener();
  }
}

function player() {
  const audio = new FakeAudio();
  const played: string[] = [];
  const asked: string[] = [];
  const p = new VoicePlayer({
    audio: () => audio,
    resolve: (id) => {
      asked.push(id);
      return Promise.resolve(id === "med_gone" ? undefined : `https://b/${id}`);
    },
    onPlayed: (id) => played.push(id),
  });
  return { audio, p, played, asked };
}

test("pressing play asks for the address, plays and reports the first play once", async () => {
  const { audio, p, played, asked } = player();
  await p.play("msg_1", "med_1");
  expect(asked).toEqual(["med_1"]);
  expect(audio.src).toBe("https://b/med_1");
  expect(audio.paused).toBe(false);
  expect(p.state()).toMatchObject({ messageId: "msg_1", state: "playing" });
  p.pause();
  await p.play("msg_1", "med_1");
  expect(played).toEqual(["msg_1"]);
  // The same file is not asked for again.
  expect(asked).toEqual(["med_1"]);
});

test("pausing keeps the place, and playing resumes from it", async () => {
  const { audio, p } = player();
  await p.play("msg_1", "med_1");
  audio.currentTime = 12.5;
  audio.emit("timeupdate");
  expect(p.state()?.position.total({ unit: "seconds" })).toBe(12.5);
  p.pause();
  expect(p.state()).toMatchObject({ state: "paused" });
  audio.currentTime = 0;
  await p.play("msg_1", "med_1");
  expect(audio.currentTime).toBe(12.5);
});

test("playing another message pauses the first and remembers where it was", async () => {
  const { audio, p } = player();
  await p.play("msg_1", "med_1");
  audio.currentTime = 4;
  audio.emit("timeupdate");
  await p.play("msg_2", "med_2");
  expect(p.state()?.messageId).toBe("msg_2");
  expect(audio.src).toBe("https://b/med_2");
  await p.play("msg_1", "med_1");
  expect(audio.currentTime).toBe(4);
});

test("speed applies to what plays and to the next message", async () => {
  const { audio, p } = player();
  await p.play("msg_1", "med_1");
  p.setRate(1.5);
  expect(audio.playbackRate).toBe(1.5);
  expect(p.state()?.rate).toBe(1.5);
  await p.play("msg_2", "med_2");
  expect(audio.playbackRate).toBe(1.5);
});

test("a file with no address does not play, and the end resets the place", async () => {
  const { audio, p } = player();
  await p.play("msg_x", "med_gone");
  expect(p.state()).toBeUndefined();
  await p.play("msg_1", "med_1");
  audio.emit("ended");
  expect(p.state()).toBeUndefined();
  await p.play("msg_1", "med_1");
  expect(audio.currentTime).toBe(0);
});

test("seeking moves a playing message and remembers a paused one", async () => {
  const { audio, p } = player();
  await p.play("msg_1", "med_1");
  p.seek("msg_1", Temporal.Duration.from({ seconds: 30 }));
  expect(audio.currentTime).toBe(30);
  p.pause();
  p.seek("msg_1", Temporal.Duration.from({ seconds: 5 }));
  await p.play("msg_1", "med_1");
  expect(audio.currentTime).toBe(5);
});
