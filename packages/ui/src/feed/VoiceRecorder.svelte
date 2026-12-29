<!--
  The microphone control of the composer (04 §5.6, 03 §6.2): hold to record,
  slide toward the start side to cancel, slide up to lock for hands-free
  recording, release to send. It is a view over a `RecorderSource` it is given
  (native through the bridge, the web through `MediaRecorder`) and measures
  nothing: the source reports the elapsed time and the input level.

  A tap with a finger records nothing and says "Hold to record, release to
  send". A mouse click, the keyboard and assistive technology start a locked
  recording with Discard, Pause and Send instead, and Escape discards. A paused
  recording resumes into the same file, if the source can pause. A press shorter
  than a second is not sent, and a bubble says it was too short; a recording
  that stops with nothing in it (a silent or broken input) is not sent either,
  and a bubble says so. At the limit (five minutes) the
  recording stops and is handed over.

  This is the controller: it runs the gestures (`recorderStep`), the source
  and the haptics, and `RecorderView` draws them. The haptics play the
  patterns of `VOICE_HAPTICS` through the haptics service and are also
  reported through `onHaptic`.
-->
<script lang="ts">
  import { getAnnouncer } from "../a11y/announcer.ts";
  import { playPattern, useHaptics } from "../context/haptics.ts";
  import { getOptionalThemeContext } from "../context/theme.ts";
  import { reducedMotion } from "../internal/motion.ts";
  import type { MsgRef, TextContent } from "../msg.ts";
  import {
    DEFAULT_MAX_DURATION,
    type DiscardReason,
    IDLE,
    type MicPermission,
    pushLevel,
    type RecordedVoice,
    type RecorderEffect,
    type RecorderEvent,
    type RecorderSource,
    recorderStep,
    type RecorderState,
    slide,
  } from "./recorder.ts";
  import BackHandler from "../nav/BackHandler.svelte";
  import type { BackResult } from "../nav/back.ts";
  import RecorderView from "./RecorderView.svelte";
  import { type VoiceHaptic, VOICE_HAPTICS } from "./voice-haptics.ts";

  interface Props {
    source: RecorderSource;
    permission?: MicPermission;
    maxDuration?: Temporal.Duration | undefined;
    disabled?: boolean;
    disabledReason?: TextContent | undefined;
    /** The recording ended and is ready to send. `limit` is true when it hit the limit. */
    onRecorded: (voice: RecordedVoice, info: { readonly limit: boolean }) => void;
    /** The mic was pressed without permission: open the primer. */
    onNeedPermission?: (() => void) | undefined;
    /** A recording was thrown away: cancelled, under a second, a tap, or interrupted. */
    onDiscard?: ((reason: DiscardReason) => void) | undefined;
    onHaptic?: ((kind: VoiceHaptic) => void) | undefined;
    /** The source could not start. */
    onError?: (() => void) | undefined;
    /** Whether a recording is going, so the composer can hide its field. */
    active?: boolean;
  }

  let {
    source,
    permission = "granted",
    maxDuration = DEFAULT_MAX_DURATION,
    disabled = false,
    disabledReason,
    onRecorded,
    onNeedPermission,
    onDiscard,
    onHaptic,
    onError,
    active = $bindable(false),
  }: Props = $props();

  /** How long the bin animation of a slid-away recording runs. */
  const BIN_MS = 1000;
  /** How long "Hold to record, release to send" stays. */
  const HINT_MS = 2500;

  const announcer = getAnnouncer();
  const haptics = useHaptics();
  const theme = getOptionalThemeContext();

  let rec = $state<RecorderState>(IDLE);
  let elapsed = $state(Temporal.Duration.from({ seconds: 0 }));
  let level = $state(0);
  let bars = $state<number[]>([]);
  let binning = $state(false);
  let hint = $state<MsgRef>();
  let button = $state<HTMLButtonElement>();
  let sendButton = $state<HTMLButtonElement>();
  let origin: { x: number; y: number; rtl: boolean } | undefined;
  /** The recording was started from the keyboard: focus follows it. */
  let keyboard = false;
  /** The Send button focus last moved to. */
  let focusedSend: HTMLButtonElement | undefined;
  let binTimer: ReturnType<typeof setTimeout> | undefined;
  let hintTimer: ReturnType<typeof setTimeout> | undefined;

  $effect(() => {
    active = rec.phase !== "idle" || binning;
  });

  $effect(() => () => {
    clearTimeout(binTimer);
    clearTimeout(hintTimer);
  });

  const left = $derived(
    Temporal.Duration.compare(elapsed, maxDuration) >= 0 ? Temporal.Duration.from({ seconds: 0 }) : maxDuration.subtract(elapsed),
  );
  const slid = $derived(slide(rec));

  function feel(kind: VoiceHaptic): void {
    playPattern(haptics, VOICE_HAPTICS[kind]);
    onHaptic?.(kind);
  }

  function bin(): void {
    if (reducedMotion(theme?.motion ?? "system")) return;
    clearTimeout(binTimer);
    binning = true;
    binTimer = setTimeout(() => (binning = false), BIN_MS);
  }

  /** A bubble over the mic for a moment, and the same words announced. */
  function showHint(msg: MsgRef): void {
    clearTimeout(hintTimer);
    hint = msg;
    hintTimer = setTimeout(() => (hint = undefined), HINT_MS);
    announcer?.announce(msg);
  }

  /** Nothing was captured (a silent or broken input): there is nothing to send. */
  const empty = (voice: RecordedVoice): boolean =>
    voice.bytes === 0 || (voice.file instanceof Blob && voice.file.size === 0);

  function run(effect: RecorderEffect, before: RecorderState): void {
    switch (effect.type) {
      case "start":
        elapsed = Temporal.Duration.from({ seconds: 0 });
        level = 0;
        bars = [];
        source.start({
          onLevel: (value) => {
            level = Math.min(1, Math.max(0, value));
            bars = pushLevel(bars, value);
          },
          onElapsed: (value) => {
            elapsed = value;
            dispatch({ type: "elapsed", elapsed: value });
          },
        }).then(
          () => dispatch({ type: "started" }),
          () => {
            dispatch({ type: "startFailed" });
            onError?.();
          },
        );
        break;
      case "finish":
        source.stop().then(
          (voice) => {
            if (empty(voice)) {
              onDiscard?.("empty");
              showHint({ key: "feed.recorder.empty" });
              return;
            }
            onRecorded(voice, { limit: effect.reason === "limit" });
          },
          () => onError?.(),
        );
        if (effect.reason === "limit") announcer?.announce({ key: "feed.recorder.limitReached" });
        break;
      case "discard":
        void source.cancel();
        onDiscard?.(effect.reason);
        // Under a second is not sent: say so, so it is not a silent failure.
        if (effect.reason === "tooShort") showHint({ key: "feed.recorder.tooShort" });
        if (effect.reason === "cancelled") {
          announcer?.announce({ key: "feed.recorder.cancelled" });
          if (before.phase === "holding") bin();
        }
        break;
      case "haptic":
        feel(effect.kind);
        if (effect.kind === "lock") announcer?.announce({ key: "feed.recorder.locked" });
        if (effect.kind === "start") announcer?.announce({ key: "feed.recorder.recording" });
        break;
      case "hint":
        showHint({ key: "feed.recorder.holdHint" });
        break;
      case "pause":
        void source.pause?.().catch(() => onError?.());
        announcer?.announce({ key: "feed.recorder.paused" });
        break;
      case "resume":
        void source.resume?.().catch(() => onError?.());
        announcer?.announce({ key: "feed.recorder.resumed" });
        break;
    }
  }

  function dispatch(event: RecorderEvent): void {
    const before = rec;
    const step = recorderStep(before, event, { maxDuration });
    rec = step.state;
    for (const effect of step.effects) run(effect, before);
  }

  function begin(event: RecorderEvent & { type: "press" | "tap" }): boolean {
    if (disabled || rec.phase !== "idle") return false;
    if (permission !== "granted") {
      onNeedPermission?.();
      return false;
    }
    clearTimeout(binTimer);
    binning = false;
    hint = undefined;
    dispatch(event);
    return true;
  }

  // Focus follows a recording started from the keyboard: to Send once it is
  // locked, and back to the mic once it is over.
  $effect(() => {
    // Read first: `keyboard` is not reactive, these are.
    const { phase } = rec;
    const send = sendButton;
    const mic = button;
    if (!keyboard) return;
    // Once per lock: a pause after it must not pull focus back to Send.
    if (phase === "locked") {
      if (send !== undefined && send !== null && focusedSend !== send) {
        focusedSend = send;
        send.focus();
      }
    }
    else if (phase === "idle" && !binning) {
      keyboard = false;
      mic?.focus();
    }
  });

  $effect(() => {
    const target = button;
    // The button unmounts while the recording is locked, and then it is null.
    if (target === undefined || target === null) return;
    const down = (event: PointerEvent): void => {
      if (event.button !== 0) return;
      if (!begin({ type: "press", touch: event.pointerType === "touch" || event.pointerType === "pen" })) return;
      keyboard = false;
      try {
        target.setPointerCapture(event.pointerId);
      } catch {
        // A pointer the browser no longer tracks: the hold goes on uncaptured.
      }
      origin = { x: event.clientX, y: event.clientY, rtl: getComputedStyle(target).direction === "rtl" };
    };
    const move = (event: PointerEvent): void => {
      if (origin === undefined) return;
      const dx = event.clientX - origin.x;
      dispatch({ type: "move", dx: origin.rtl ? -dx : dx, dy: event.clientY - origin.y });
      // A slide that cancels or locks ends the hold here.
      if (rec.phase !== "holding" && rec.phase !== "starting") origin = undefined;
    };
    const up = (): void => {
      if (origin === undefined) return;
      origin = undefined;
      dispatch({ type: "release", elapsed });
    };
    const cancel = (): void => {
      if (origin === undefined) return;
      origin = undefined;
      dispatch({ type: "interrupt" });
    };
    // A click without a pointer (keyboard, switch, screen reader) is a tap.
    const click = (event: MouseEvent): void => {
      if (event.detail === 0 && begin({ type: "tap" })) keyboard = true;
    };
    const menu = (event: Event): void => event.preventDefault();
    target.addEventListener("pointerdown", down);
    target.addEventListener("pointermove", move);
    target.addEventListener("pointerup", up);
    target.addEventListener("pointercancel", cancel);
    target.addEventListener("click", click);
    target.addEventListener("contextmenu", menu);
    return () => {
      target.removeEventListener("pointerdown", down);
      target.removeEventListener("pointermove", move);
      target.removeEventListener("pointerup", up);
      target.removeEventListener("pointercancel", cancel);
      target.removeEventListener("click", click);
      target.removeEventListener("contextmenu", menu);
    };
  });

  // The system back discards a recording, as Escape does: back never leaves
  // the screen with a recording in it.
  function discardOnBack(): BackResult {
    origin = undefined;
    dispatch({ type: "cancel" });
    return "handled";
  }

  // Escape discards a recording, held or locked.
  function keydown(event: KeyboardEvent): void {
    if (event.key !== "Escape" || rec.phase === "idle" || event.defaultPrevented) return;
    event.preventDefault();
    event.stopPropagation();
    origin = undefined;
    dispatch({ type: "cancel" });
  }
</script>

<svelte:window onkeydown={keydown} />
<BackHandler enabled={rec.phase !== "idle"} onBack={discardOnBack} />

<RecorderView
  phase={rec.phase}
  cancel={slid.cancel}
  lock={slid.lock}
  {elapsed}
  {left}
  {level}
  {bars}
  {binning}
  {hint}
  paused={rec.paused}
  canPause={source.pause !== undefined && source.resume !== undefined}
  {disabled}
  {disabledReason}
  bind:button
  bind:sendButton
  onDiscard={() => dispatch({ type: "cancel" })}
  onSend={() => dispatch({ type: "send", elapsed })}
  onPause={() => dispatch({ type: "pause" })}
  onResume={() => dispatch({ type: "resume" })}
/>
