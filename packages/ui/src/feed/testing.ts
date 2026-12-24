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
  };
}

export function fakeRecorder(
  options: { readonly failStart?: boolean } = {},
): FakeRecorder {
  let listener: RecorderListener | undefined;
  let elapsed = Temporal.Duration.from({ seconds: 0 });
  const calls = { started: 0, stopped: 0, cancelled: 0 };
  return {
    calls,
    start(next) {
      if (options.failStart === true) {
        return Promise.reject(new Error("no device"));
      }
      calls.started += 1;
      listener = next;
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
      };
      return Promise.resolve(voice);
    },
    cancel() {
      calls.cancelled += 1;
      listener = undefined;
      return Promise.resolve();
    },
    advance(by) {
      elapsed = elapsed.add(by);
      listener?.onElapsed(elapsed);
    },
    level(value) {
      listener?.onLevel(value);
    },
  };
}
