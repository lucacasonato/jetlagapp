// The voice recorder's source and gesture rules (04 §5.6 `VoiceRecorder`,
// 03 §6.2). The component is a view over a source it is given: native through
// the bridge (NAT-07a), the web through `MediaRecorder`. The rules below are
// pure, so the gestures are tested without a browser.

/** What a source hands back when it stops. */
export interface RecordedVoice {
  readonly duration: Temporal.Duration;
  /** About 100 peaks, 0 to 255. The server makes its own (SRV-07b). */
  readonly waveform: readonly number[];
  /** The bytes on the web, or the file the native recorder wrote. */
  readonly file: Blob | { readonly uri: string };
}

export interface RecorderListener {
  /** The live input level, 0 to 1. Called often. */
  onLevel(level: number): void;
  /** How long it has been recording. The view measures nothing itself. */
  onElapsed(elapsed: Temporal.Duration): void;
}

export interface RecorderSource {
  /** Starts capturing. Rejects when it cannot (no device, permission lost). */
  start(listener: RecorderListener): Promise<void>;
  /** Stops and returns the recording. */
  stop(): Promise<RecordedVoice>;
  /** Stops and throws the recording away. */
  cancel(): Promise<void>;
}

export type MicPermission = "granted" | "prompt" | "denied" | "unsupported";

/** A press that ends before this is a tap: it starts hands-free recording. */
export const TAP_LIMIT = Temporal.Duration.from({ milliseconds: 400 });
/** Anything shorter is dropped without a message (04 §5.6). */
export const MIN_DURATION = Temporal.Duration.from({ seconds: 1 });
export const DEFAULT_MAX_DURATION = Temporal.Duration.from({ minutes: 5 });
/** How far a press moves to lock or cancel, in CSS pixels. */
export const LOCK_DISTANCE = 64;
export const CANCEL_DISTANCE = 96;

export type RecorderPhase = "idle" | "starting" | "holding" | "locked";

export interface RecorderState {
  readonly phase: RecorderPhase;
  /** `starting`: the press ended before the source was ready. */
  readonly released: boolean;
  /** `starting`: it was cancelled before the source was ready. */
  readonly cancelled: boolean;
  /** Movement of a held press: `dx` is negative toward the cancel side. */
  readonly dx: number;
  readonly dy: number;
}

export const IDLE: RecorderState = {
  phase: "idle",
  released: false,
  cancelled: false,
  dx: 0,
  dy: 0,
};

export type RecorderEvent =
  /** A pointer went down on the mic. */
  | { readonly type: "press" }
  /** Keyboard or assistive technology: start hands-free recording. */
  | { readonly type: "tap" }
  | { readonly type: "move"; readonly dx: number; readonly dy: number }
  | { readonly type: "release"; readonly elapsed: Temporal.Duration }
  /** The pointer was lost (a call, a system gesture). */
  | { readonly type: "interrupt" }
  | { readonly type: "started" }
  | { readonly type: "startFailed" }
  | { readonly type: "elapsed"; readonly elapsed: Temporal.Duration }
  /** The send button of a locked recording. */
  | { readonly type: "send"; readonly elapsed: Temporal.Duration }
  | { readonly type: "cancel" };

export type RecorderEffect =
  | { readonly type: "start" }
  | { readonly type: "finish"; readonly reason: "released" | "send" | "limit" }
  | {
    readonly type: "discard";
    readonly reason: "cancelled" | "tooShort" | "failed" | "interrupted";
  }
  | { readonly type: "haptic"; readonly kind: "start" | "lock" | "cancel" };

export interface RecorderStep {
  readonly state: RecorderState;
  readonly effects: readonly RecorderEffect[];
}

export interface RecorderOptions {
  readonly maxDuration: Temporal.Duration;
}

const at = (state: RecorderState, effects: RecorderEffect[] = []) => ({
  state,
  effects,
});
const longer = (a: Temporal.Duration, b: Temporal.Duration) =>
  Temporal.Duration.compare(a, b) >= 0;

/** Whether a held press has moved far enough to cancel. */
export const cancelArmed = (state: RecorderState): boolean =>
  state.phase === "holding" && state.dx <= -CANCEL_DISTANCE;

/** Whether a held press has moved far enough up to lock. */
export const lockArmed = (state: RecorderState): boolean =>
  state.phase === "holding" && state.dy <= -LOCK_DISTANCE;

function idleStep(event: RecorderEvent): RecorderStep {
  if (event.type === "press") {
    return at({ ...IDLE, phase: "starting" }, [{ type: "start" }]);
  }
  if (event.type === "tap") {
    // Hands-free: the first thing that happens is `locked`.
    return at({ ...IDLE, phase: "starting", released: true }, [
      { type: "start" },
    ]);
  }
  return at(IDLE);
}

function startingStep(
  state: RecorderState,
  event: RecorderEvent,
): RecorderStep {
  switch (event.type) {
    case "release":
      return at({ ...state, released: true });
    case "interrupt":
    case "cancel":
      return at({ ...state, cancelled: true });
    case "started":
      if (state.cancelled) {
        return at(IDLE, [{ type: "discard", reason: "cancelled" }]);
      }
      return state.released
        ? at({ ...IDLE, phase: "locked" }, [{ type: "haptic", kind: "lock" }])
        : at({ ...IDLE, phase: "holding" }, [{
          type: "haptic",
          kind: "start",
        }]);
    case "startFailed":
      return at(IDLE);
    default:
      return at(state);
  }
}

function holdingStep(
  state: RecorderState,
  event: RecorderEvent,
  options: RecorderOptions,
): RecorderStep {
  switch (event.type) {
    case "move": {
      const next = { ...state, dx: event.dx, dy: event.dy };
      if (cancelArmed(next)) {
        return at(IDLE, [
          { type: "haptic", kind: "cancel" },
          { type: "discard", reason: "cancelled" },
        ]);
      }
      if (lockArmed(next)) {
        return at({ ...IDLE, phase: "locked" }, [
          { type: "haptic", kind: "lock" },
        ]);
      }
      return at(next);
    }
    case "release":
      if (!longer(event.elapsed, TAP_LIMIT)) {
        // A tap: keep recording, hands free.
        return at({ ...IDLE, phase: "locked" }, [
          { type: "haptic", kind: "lock" },
        ]);
      }
      return longer(event.elapsed, MIN_DURATION)
        ? at(IDLE, [{ type: "finish", reason: "released" }])
        : at(IDLE, [{ type: "discard", reason: "tooShort" }]);
    case "interrupt":
      return at(IDLE, [{ type: "discard", reason: "interrupted" }]);
    case "cancel":
      return at(IDLE, [
        { type: "haptic", kind: "cancel" },
        { type: "discard", reason: "cancelled" },
      ]);
    case "elapsed":
      return longer(event.elapsed, options.maxDuration)
        ? at(IDLE, [{ type: "finish", reason: "limit" }])
        : at(state);
    default:
      return at(state);
  }
}

function lockedStep(
  state: RecorderState,
  event: RecorderEvent,
  options: RecorderOptions,
): RecorderStep {
  switch (event.type) {
    case "send":
      return longer(event.elapsed, MIN_DURATION)
        ? at(IDLE, [{ type: "finish", reason: "send" }])
        : at(IDLE, [{ type: "discard", reason: "tooShort" }]);
    case "cancel":
      return at(IDLE, [
        { type: "haptic", kind: "cancel" },
        { type: "discard", reason: "cancelled" },
      ]);
    case "interrupt":
      return at(IDLE, [{ type: "discard", reason: "interrupted" }]);
    case "elapsed":
      return longer(event.elapsed, options.maxDuration)
        ? at(IDLE, [{ type: "finish", reason: "limit" }])
        : at(state);
    default:
      return at(state);
  }
}

/** One step of the recorder. Pure: the component runs the effects. */
export function recorderStep(
  state: RecorderState,
  event: RecorderEvent,
  options: RecorderOptions = { maxDuration: DEFAULT_MAX_DURATION },
): RecorderStep {
  switch (state.phase) {
    case "idle":
      return idleStep(event);
    case "starting":
      return startingStep(state, event);
    case "holding":
      return holdingStep(state, event, options);
    case "locked":
      return lockedStep(state, event, options);
  }
}
