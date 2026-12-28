<!--
  The microphone control of the composer (04 §5.6, 03 §6.2): hold to record,
  slide toward the start side to cancel, slide up to lock for hands-free
  recording, release to send. It is a view over a `RecorderSource` it is given
  (native through the bridge, the web through `MediaRecorder`) and measures
  nothing: the source reports the elapsed time and the input level.

  Without a press-and-hold there is another way for everyone: a tap, or the
  keyboard, starts a locked recording with cancel and send buttons. A press
  shorter than a second is dropped without a message. At the limit (five
  minutes) the recording stops and is handed over.

  The panel covers the nearest positioned ancestor, so in the composer it
  replaces the field while recording. Its haptics (start, lock, cancel, stop)
  play through the haptics service and are also reported through `onHaptic`.
-->
<script lang="ts">
  import IconButton from "../actions/IconButton.svelte";
  import { getAnnouncer } from "../a11y/announcer.ts";
  import { getMessagesContext } from "../context/messages.ts";
  import { useHaptics } from "../context/haptics.ts";
  import { useLook } from "../context/look.ts";
  import Icon from "../foundations/Icon.svelte";
  import Pressable from "../foundations/Pressable.svelte";
  import Text from "../foundations/Text.svelte";
  import type { TextContent } from "../msg.ts";
  import {
    CANCEL_DISTANCE,
    DEFAULT_MAX_DURATION,
    IDLE,
    type MicPermission,
    type RecordedVoice,
    type RecorderEffect,
    type RecorderEvent,
    type RecorderSource,
    recorderStep,
    type RecorderState,
  } from "./recorder.ts";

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
    /** A recording was thrown away: cancelled, under a second, or interrupted. */
    onDiscard?: ((reason: "cancelled" | "tooShort" | "failed" | "interrupted") => void) | undefined;
    onHaptic?: ((kind: "start" | "lock" | "cancel") => void) | undefined;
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

  const messages = getMessagesContext();
  const look = useLook();
  const announcer = getAnnouncer();
  const haptics = useHaptics();

  let rec = $state<RecorderState>(IDLE);
  let elapsed = $state(Temporal.Duration.from({ seconds: 0 }));
  let level = $state(0);
  let button = $state<HTMLButtonElement>();
  let origin: { x: number; y: number; rtl: boolean } | undefined;

  $effect(() => {
    active = rec.phase !== "idle";
  });

  const left = $derived(
    Temporal.Duration.compare(elapsed, maxDuration) >= 0 ? Temporal.Duration.from({ seconds: 0 }) : maxDuration.subtract(elapsed),
  );

  function run(effect: RecorderEffect): void {
    switch (effect.type) {
      case "start":
        elapsed = Temporal.Duration.from({ seconds: 0 });
        level = 0;
        source.start({
          onLevel: (value) => (level = Math.min(1, Math.max(0, value))),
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
        haptics.impact("light");
        source.stop().then((voice) => onRecorded(voice, { limit: effect.reason === "limit" }), () => onError?.());
        if (effect.reason === "limit") announcer?.announce({ key: "feed.recorder.limitReached" });
        break;
      case "discard":
        void source.cancel();
        onDiscard?.(effect.reason);
        if (effect.reason === "cancelled") announcer?.announce({ key: "feed.recorder.cancelled" });
        break;
      case "haptic":
        if (effect.kind === "start") haptics.impact("medium");
        else if (effect.kind === "lock") haptics.impact("light");
        else haptics.notify("warning");
        onHaptic?.(effect.kind);
        if (effect.kind === "lock") announcer?.announce({ key: "feed.recorder.locked" });
        if (effect.kind === "start") announcer?.announce({ key: "feed.recorder.recording" });
        break;
    }
  }

  function dispatch(event: RecorderEvent): void {
    const step = recorderStep(rec, event, { maxDuration });
    rec = step.state;
    for (const effect of step.effects) run(effect);
  }

  function begin(kind: "press" | "tap"): boolean {
    if (disabled || rec.phase !== "idle") return false;
    if (permission !== "granted") {
      onNeedPermission?.();
      return false;
    }
    dispatch({ type: kind });
    return true;
  }

  $effect(() => {
    const target = button;
    // The button unmounts while the recording is locked, and then it is null.
    if (target === undefined || target === null) return;
    const down = (event: PointerEvent): void => {
      if (event.button !== 0 || !begin("press")) return;
      target.setPointerCapture(event.pointerId);
      origin = { x: event.clientX, y: event.clientY, rtl: getComputedStyle(target).direction === "rtl" };
    };
    const move = (event: PointerEvent): void => {
      if (origin === undefined) return;
      const dx = event.clientX - origin.x;
      dispatch({ type: "move", dx: origin.rtl ? -dx : dx, dy: event.clientY - origin.y });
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
      if (event.detail === 0) begin("tap");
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

  const cancelProgress = $derived(Math.min(1, Math.max(0, -rec.dx / CANCEL_DISTANCE)));
</script>

<span class="recorder" data-phase={rec.phase} data-look={look.value}>
  {#if rec.phase !== "locked"}
    <span class="mic" data-held={rec.phase === "holding" || undefined}>
      <Pressable
        bind:element={button}
        label={{ key: "feed.recorder.mic" }}
        {disabled}
        {disabledReason}
        radius="pill"
        pressed={rec.phase === "holding" || rec.phase === "starting"}
      >
        <span class="mic-face"><Icon name="feed.mic" size="md" /></span>
      </Pressable>
    </span>
  {/if}

  {#if rec.phase !== "idle"}
    <div class="panel" role="group" aria-label={messages.resolve({ key: "feed.recorder.panel" })} data-phase={rec.phase}>
      <span class="dot" aria-hidden="true"></span>
      <span class="timer" role="timer" aria-label={messages.resolve({ key: "feed.recorder.elapsed", params: { elapsed } })}>
        <Text msg={{ key: "feed.recorder.timer", params: { elapsed } }} role="timerS" tone="inherit" numeric />
      </span>
      <span class="level" aria-hidden="true"><span class="fill" style:--level={level}></span></span>
      {#if rec.phase === "locked"}
        <Text msg={{ key: "feed.recorder.left", params: { left } }} role="caption" tone="secondary" numeric />
        <IconButton icon="feed.trash" label={{ key: "feed.recorder.cancel" }} onPress={() => dispatch({ type: "cancel" })} />
        <IconButton
          icon="feed.send"
          variant="filled"
          size="lg"
          label={{ key: "feed.recorder.send" }}
          onPress={() => dispatch({ type: "send", elapsed })}
        />
      {:else}
        <span class="hint" style:--cancel={cancelProgress}>
          <span class="back"><Icon name="ui.chevronRight" size="sm" mirrorInRtl={false} /></span>
          <Text msg={{ key: "feed.recorder.slideCancel" }} role="label" tone="inherit" />
        </span>
        <span class="lock"><Icon name="ui.lock" size="sm" /><Text msg={{ key: "feed.recorder.slideLock" }} role="caption" tone="inherit" /></span>
      {/if}
    </div>
  {/if}
</span>

<style>
  .recorder {
    display: contents;
  }

  .mic {
    display: inline-flex;
    border-radius: var(--wp-radius-pill);
    touch-action: none;
    user-select: none;
    -webkit-touch-callout: none;
    --wp-pressable-fg: var(--wp-sys-text-primary);
  }

  .mic :global(.pressable) {
    touch-action: none;
  }

  .mic-face {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-inline-size: var(--wp-size-target-min);
    min-block-size: var(--wp-size-target-min);
    border-radius: var(--wp-radius-pill);
    color: var(--wp-sys-text-secondary);
    transition:
      transform var(--wp-motion-duration-fast) var(--wp-motion-easing-standard),
      background-color var(--wp-motion-duration-fast);
  }

  /* Held: the mic swells into a red disc under the finger. */
  .mic[data-held] .mic-face {
    background: var(--wp-sys-status-danger-fg);
    color: var(--wp-sys-surface-base);
    transform: scale(1.3);
  }

  .panel {
    position: absolute;
    inset: 0;
    z-index: 1;
    display: flex;
    gap: var(--wp-space-300);
    align-items: center;
    box-sizing: border-box;
    padding-inline: var(--wp-space-300);
    background: var(--wp-sys-surface-base);
    color: var(--wp-sys-text-primary);
    pointer-events: none;
  }

  .panel :global(button) {
    pointer-events: auto;
  }

  .panel[data-phase="holding"],
  .panel[data-phase="starting"] {
    inset-inline-end: calc(var(--wp-size-target-min) + var(--wp-space-200));
  }

  .dot {
    flex: none;
    inline-size: var(--wp-space-300);
    block-size: var(--wp-space-300);
    border-radius: var(--wp-radius-pill);
    background: var(--wp-sys-status-danger-fg);
  }

  .level {
    flex: 1;
    min-inline-size: 0;
    block-size: var(--wp-space-100);
    overflow: hidden;
    border-radius: var(--wp-radius-pill);
    background: var(--wp-sys-surface-sunken);
  }

  .fill {
    display: block;
    block-size: 100%;
    inline-size: calc(var(--level) * 100%);
    border-radius: inherit;
    background: var(--wp-accent);
  }

  .hint {
    display: inline-flex;
    gap: var(--wp-space-050);
    align-items: center;
    color: var(--wp-sys-text-secondary);
    opacity: calc(1 - var(--cancel) * 0.6);
  }

  .back {
    display: inline-flex;
    transform: scaleX(-1);
  }

  .back:dir(rtl) {
    transform: none;
  }

  .lock {
    position: absolute;
    inset-block-end: 100%;
    inset-inline-end: 0;
    display: inline-flex;
    gap: var(--wp-space-050);
    align-items: center;
    padding: var(--wp-space-100) var(--wp-space-200);
    border-radius: var(--wp-radius-pill);
    background: var(--wp-sys-surface-raised);
    color: var(--wp-sys-text-secondary);
    box-shadow: var(--wp-elevation-1-shadow);
  }

  @media (prefers-reduced-motion: no-preference) {
    .fill {
      transition: inline-size var(--wp-motion-duration-fast) var(--wp-motion-easing-standard);
    }
  }
</style>
