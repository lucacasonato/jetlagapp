import type {
  RecordedVoice,
  RecorderListener,
  RecorderSource,
} from "./recorder.ts";

// A recorder source for stories and tests. It records nothing: time passes
// when `advance` is called, so a gesture can be tested without waiting.

export interface FakeRecorder extends RecorderSource {
  /** Moves the elapsed time on and reports it. */
  advance(by: Temporal.Duration): void;
  /** Reports an input level, 0 to 1. */
  level(value: number): void;
  readonly calls: {
    readonly started: number;
    readonly stopped: number;
    readonly cancelled: number;
    readonly paused: number;
    readonly resumed: number;
  };
}

export function fakeRecorder(
  options: {
    readonly failStart?: boolean;
    /** Every recording comes back with nothing in it, like a dead input. */
    readonly silent?: boolean;
  } = {},
): FakeRecorder {
  let listener: RecorderListener | undefined;
  let elapsed = Temporal.Duration.from({ seconds: 0 });
  let paused = false;
  const calls = { started: 0, stopped: 0, cancelled: 0, paused: 0, resumed: 0 };
  return {
    calls,
    start(next) {
      if (options.failStart === true) {
        return Promise.reject(new Error("no device"));
      }
      calls.started += 1;
      listener = next;
      paused = false;
      elapsed = Temporal.Duration.from({ seconds: 0 });
      return Promise.resolve();
    },
    stop() {
      calls.stopped += 1;
      listener = undefined;
      const voice: RecordedVoice = {
        duration: elapsed,
        waveform: Array.from(
          { length: 100 },
          (_, i) => 40 + Math.round(90 * Math.abs(Math.sin(i / 7))),
        ),
        file: { uri: "fake://voice" },
        bytes: options.silent === true ? 0 : 4096,
      };
      return Promise.resolve(voice);
    },
    cancel() {
      calls.cancelled += 1;
      listener = undefined;
      return Promise.resolve();
    },
    pause() {
      calls.paused += 1;
      paused = true;
      return Promise.resolve();
    },
    resume() {
      calls.resumed += 1;
      paused = false;
      return Promise.resolve();
    },
    advance(by) {
      // Paused time is not recorded.
      if (paused) return;
      elapsed = elapsed.add(by);
      listener?.onElapsed(elapsed);
    },
    level(value) {
      if (paused) return;
      listener?.onLevel(value);
    },
  };
}
