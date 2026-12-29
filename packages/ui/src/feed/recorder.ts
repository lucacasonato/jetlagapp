// The voice recorder's source and gesture rules (04 §5.6 `VoiceRecorder`,
// 03 §6.2). The component is a view over a source it is given: native through
// the bridge (NAT-07a), the web through `MediaRecorder`. The rules below are
// pure, so the gestures are tested without a browser.

import type { VoiceHaptic } from "./voice-haptics.ts";

/** What a source hands back when it stops. */
export interface RecordedVoice {
  readonly duration: Temporal.Duration;
  /** About 100 peaks, 0 to 255. The server makes its own (SRV-07b). */
  readonly waveform: readonly number[];
  /** The bytes on the web, or the file the native recorder wrote. */
  readonly file: Blob | { readonly uri: string };
  /** The size of the file, where the source knows it. 0 is nothing recorded. */
  readonly bytes?: number;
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
  /**
   * Pauses a recording, which `resume` carries on in the same file. Paused
   * time is not elapsed time, and no levels come meanwhile. A source without
   * them cannot pause, and the recorder offers no pause button.
   */
  pause?(): Promise<void>;
  resume?(): Promise<void>;
}

export type MicPermission = "granted" | "prompt" | "denied" | "unsupported";

/** A press that ends before this is a tap, not a hold. */
export const TAP_LIMIT = Temporal.Duration.from({ milliseconds: 400 });
/** Anything shorter is dropped without a message (04 §5.6). */
export const MIN_DURATION = Temporal.Duration.from({ seconds: 1 });
export const DEFAULT_MAX_DURATION = Temporal.Duration.from({ minutes: 5 });
/** How far a press moves to lock or cancel, in CSS pixels. */
export const LOCK_DISTANCE = 64;
export const CANCEL_DISTANCE = 96;
/** The share of either distance where a slide ticks, on the way out and back. */
export const DETENT = 0.5;

export type RecorderPhase = "idle" | "starting" | "holding" | "locked";

/** Why a recording was thrown away. `tap` is a touch too short to be a hold. */
export type DiscardReason =
  | "cancelled"
  | "tooShort"
  | "failed"
  | "interrupted"
  | "tap"
  /** It stopped with nothing in the file: a silent or broken input. */
  | "empty";

export interface RecorderState {
  readonly phase: RecorderPhase;
  /** The press is a finger or a pen, where a tap only explains the gesture. */
  readonly touch: boolean;
  /** `starting`: the press ended before the source was ready. */
  readonly released: boolean;
  /** `starting`: it was cancelled before the source was ready. */
  readonly cancelled: boolean;
  /** `starting`: a touch ended so soon it was a tap. */
  readonly tapped: boolean;
  /** `locked`: the recording is paused. */
  readonly paused: boolean;
  /** Movement of a held press: `dx` is negative toward the cancel side. */
  readonly dx: number;
  readonly dy: number;
}

export const IDLE: RecorderState = {
  phase: "idle",
  touch: false,
  released: false,
  cancelled: false,
  tapped: false,
  paused: false,
  dx: 0,
  dy: 0,
};

export type RecorderEvent =
  /** A pointer went down on the mic. `touch` for a finger or a pen. */
  | { readonly type: "press"; readonly touch?: boolean }
  /** A mouse click, the keyboard or assistive technology: hands free. */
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
  /** The discard button, Escape, or a slide past the cancel distance. */
  | { readonly type: "cancel" }
  /** The pause or resume button of a locked recording. */
  | { readonly type: "pause" }
  | { readonly type: "resume" };

export type RecorderEffect =
  | { readonly type: "start" }
  | { readonly type: "finish"; readonly reason: "released" | "send" | "limit" }
  | { readonly type: "discard"; readonly reason: DiscardReason }
  | { readonly type: "haptic"; readonly kind: VoiceHaptic }
  /** Say how the mic works: a touch tapped it instead of holding it. */
  | { readonly type: "hint" }
  /** Pause or resume the source. */
  | { readonly type: "pause" }
  | { readonly type: "resume" };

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

/**
 * How far a held press has slid toward each side, 0 to 1. A slide goes one
 * way at a time: the side it has moved further toward wins, the other is 0.
 */
export function slide(
  state: RecorderState,
): { readonly cancel: number; readonly lock: number } {
  if (state.phase !== "holding") return { cancel: 0, lock: 0 };
  const left = Math.max(0, -state.dx);
  const up = Math.max(0, -state.dy);
  const clamp = (value: number) => Math.min(1, value);
  return left >= up
    ? { cancel: clamp(left / CANCEL_DISTANCE), lock: 0 }
    : { cancel: 0, lock: clamp(up / LOCK_DISTANCE) };
}

/** Whether a held press has moved far enough to cancel. */
export const cancelArmed = (state: RecorderState): boolean =>
  slide(state).cancel >= 1;

/** Whether a held press has moved far enough up to lock. */
export const lockArmed = (state: RecorderState): boolean =>
  slide(state).lock >= 1;

/** Which detent a slide is past, if any. */
function detent(state: RecorderState): "cancel" | "lock" | undefined {
  const { cancel, lock } = slide(state);
  if (cancel >= DETENT) return "cancel";
  if (lock >= DETENT) return "lock";
  return undefined;
}

const finish = (reason: "released" | "send" | "limit"): RecorderEffect[] => [
  { type: "haptic", kind: "stop" },
  { type: "finish", reason },
];

const cancelled = (): RecorderEffect[] => [
  { type: "haptic", kind: "cancel" },
  { type: "discard", reason: "cancelled" },
];

function idleStep(event: RecorderEvent): RecorderStep {
  if (event.type === "press") {
    return at({ ...IDLE, phase: "starting", touch: event.touch === true }, [
      { type: "start" },
    ]);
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
      // Nothing was recorded yet, so this is a tap. A touch only explains.
      return state.touch
        ? at({ ...state, cancelled: true, tapped: true }, [{ type: "hint" }])
        : at({ ...state, released: true });
    case "interrupt":
    case "cancel":
      return at({ ...state, cancelled: true });
    case "started":
      if (state.cancelled) {
        return at(IDLE, [{
          type: "discard",
          reason: state.tapped ? "tap" : "cancelled",
        }]);
      }
      return state.released
        ? at({ ...IDLE, phase: "locked" }, [{ type: "haptic", kind: "lock" }])
        : at({ ...IDLE, phase: "holding", touch: state.touch }, [{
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
      if (cancelArmed(next)) return at(IDLE, cancelled());
      if (lockArmed(next)) {
        return at({ ...IDLE, phase: "locked" }, [
          { type: "haptic", kind: "lock" },
        ]);
      }
      return detent(next) !== detent(state)
        ? at(next, [{ type: "haptic", kind: "threshold" }])
        : at(next);
    }
    case "release":
      if (!longer(event.elapsed, TAP_LIMIT)) {
        // A tap. With a finger it says to hold; with a mouse it keeps
        // recording, hands free, as there is no other way to hold one.
        return state.touch
          ? at(IDLE, [{ type: "discard", reason: "tap" }, { type: "hint" }])
          : at({ ...IDLE, phase: "locked" }, [
            { type: "haptic", kind: "lock" },
          ]);
      }
      return longer(event.elapsed, MIN_DURATION)
        ? at(IDLE, finish("released"))
        : at(IDLE, [{ type: "discard", reason: "tooShort" }]);
    case "interrupt":
      return at(IDLE, [{ type: "discard", reason: "interrupted" }]);
    case "cancel":
      return at(IDLE, cancelled());
    case "elapsed":
      return longer(event.elapsed, options.maxDuration)
        ? at(IDLE, finish("limit"))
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
        ? at(IDLE, finish("send"))
        : at(IDLE, [{ type: "discard", reason: "tooShort" }]);
    case "cancel":
      return at(IDLE, cancelled());
    case "interrupt":
      return at(IDLE, [{ type: "discard", reason: "interrupted" }]);
    case "elapsed":
      return longer(event.elapsed, options.maxDuration)
        ? at(IDLE, finish("limit"))
        : at(state);
    case "pause":
      return state.paused
        ? at(state)
        : at({ ...state, paused: true }, [{ type: "pause" }]);
    case "resume":
      return state.paused
        ? at({ ...state, paused: false }, [{ type: "resume" }])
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

// --- The live waveform --------------------------------------------------------

/** How many bars the live waveform keeps. */
export const LIVE_BARS = 48;
/** The lowest bar, as a share of the height, so silence still shows. */
export const LIVE_MIN = 0.12;

/**
 * Adds a level report to the live waveform: one bar per report, the oldest
 * dropped past `count`. Levels are RMS, so speech sits low on a linear scale:
 * the square root spreads it over the height.
 */
export function pushLevel(
  bars: readonly number[],
  level: number,
  count: number = LIVE_BARS,
): number[] {
  const clean = Number.isFinite(level) ? Math.min(1, Math.max(0, level)) : 0;
  const height = Math.max(LIVE_MIN, Math.min(1, Math.sqrt(clean) * 1.4));
  const next = [...bars, height];
  return next.length > count ? next.slice(next.length - count) : next;
}
