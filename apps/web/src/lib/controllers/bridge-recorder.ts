// The voice recorder's source (04 §5.6 `VoiceRecorder`) over the bridge: the
// web records with `MediaRecorder`, the shells with their own recorders, and
// both come back as a file the bridge keeps (05 §3.4). The view measures
// nothing, so this reports the elapsed time and the level.
import type { AudioRecording, JetlagBridge } from "@jetlag/bridge";
import type {
  RecordedVoice,
  RecorderListener,
  RecorderSource,
} from "@jetlag/ui";

export type RecorderBridge = Pick<
  JetlagBridge["media"],
  "recordAudio" | "stopAudio" | "cancelAudio" | "addListener"
>;

export interface BridgeRecorderOptions {
  bridge: RecorderBridge;
  maxDuration: Temporal.Duration;
  /** Milliseconds on a clock that does not jump. */
  mono(): number;
  /** Called with the file when a recording ends. */
  onFile(file: AudioRecording): void;
}

/** How many peaks a voice message carries (SRV-07b makes its own). */
const PEAKS = 100;
/** Starting is over once a level arrives, or after this long. */
const START_LIMIT_MS = 1500;
const TICK_MS = 200;

/** Reduces the levels of a recording to peaks of 0 to 255. */
export function peaksOf(levels: readonly number[]): number[] {
  if (levels.length === 0) return Array.from({ length: PEAKS }, () => 0);
  return Array.from({ length: PEAKS }, (_, i) => {
    const from = Math.floor((i * levels.length) / PEAKS);
    const to = Math.max(
      from + 1,
      Math.floor(((i + 1) * levels.length) / PEAKS),
    );
    const slice = levels.slice(from, to);
    const peak = Math.max(0, ...slice);
    return Math.round(Math.min(1, peak) * 255);
  });
}

export function bridgeRecorder(options: BridgeRecorderOptions): RecorderSource {
  const { bridge } = options;
  let recording: Promise<AudioRecording> | undefined;
  let levels: number[] = [];
  let startedAt = 0;
  let timer: ReturnType<typeof setInterval> | undefined;
  let handle: { remove(): void } | undefined;

  const end = () => {
    if (timer !== undefined) clearInterval(timer);
    timer = undefined;
    handle?.remove();
    handle = undefined;
  };

  return {
    async start(listener: RecorderListener) {
      levels = [];
      let heard: () => void = () => {};
      const first = new Promise<void>((resolve) => (heard = resolve));
      handle = bridge.addListener("audioLevel", ({ level }) => {
        levels.push(level);
        listener.onLevel(level);
        heard();
      });
      try {
        recording = bridge.recordAudio({
          maxDuration: options.maxDuration.toString() as never,
        });
        // A refusal (no permission, no device) arrives before the first level.
        await Promise.race([
          first,
          recording.then(() => undefined),
          new Promise<void>((resolve) => setTimeout(resolve, START_LIMIT_MS)),
        ]);
      } catch (error) {
        end();
        throw error;
      }
      startedAt = options.mono();
      timer = setInterval(() => {
        const elapsed = options.mono() - startedAt;
        listener.onElapsed(
          Temporal.Duration.from({ milliseconds: Math.round(elapsed) }),
        );
      }, TICK_MS);
    },
    async stop(): Promise<RecordedVoice> {
      const pending = recording;
      if (pending === undefined) throw new Error("not recording");
      end();
      await bridge.stopAudio();
      const file = await pending;
      recording = undefined;
      options.onFile(file);
      return {
        duration: Temporal.Duration.from(file.duration),
        waveform: peaksOf(levels),
        file: { uri: file.id },
      };
    },
    async cancel() {
      const pending = recording;
      end();
      recording = undefined;
      if (pending === undefined) return;
      await bridge.cancelAudio().catch(() => undefined);
      // A cancelled recording ends as a rejection; nobody wants the file.
      await pending.catch(() => undefined);
    },
  };
}
