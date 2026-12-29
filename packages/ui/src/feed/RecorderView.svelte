<!--
  What the voice recorder looks like in each of its states (04 §5.6). A view:
  it draws the state it is given and reports button presses, and
  `VoiceRecorder` runs the gestures, the source and the haptics.

  - idle: the mic.
  - holding: the mic swells into a red disc under the finger, with a halo
    that follows the input level. The panel over the field has a pulsing red
    dot, the timer and "‹ Slide to cancel", which follows a slide to the
    cancel side and fades. Above the mic a slim pill with a lock over a
    chevron: as the finger slides up, the pill shrinks upward into the lock,
    clear of the mic, and fades.
  - locked: two rows over the field, as a messenger does it. A track with the
    dot, the timer, the live waveform and the time left in the last minute;
    then Discard, Pause (or Resume) and Send.
  - binning: after a slide to cancel, the mic lifts from where the dot was,
    turns and drops into a bin that rises to catch it; the lid shuts and the
    bin sinks.
  - hint: a bubble over the mic. A tap with a finger shows "Hold to record,
    release to send"; a recording too short or silent says so.

  The panel covers the nearest positioned ancestor, so in the composer it
  replaces the field. Movement uses the motion springs; with reduced motion
  nothing moves, pulses or bins.
-->
<script lang="ts">
  import IconButton from "../actions/IconButton.svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import { useLook } from "../context/look.ts";
  import Icon from "../foundations/Icon.svelte";
  import Pressable from "../foundations/Pressable.svelte";
  import { readSpring, type Spring } from "../foundations/spring.ts";
  import Text from "../foundations/Text.svelte";
  import type { TextContent } from "../msg.ts";
  import { CANCEL_DISTANCE, type RecorderPhase } from "./recorder.ts";

  interface Props {
    phase: RecorderPhase;
    /** How far a held press has slid to the cancel side, 0 to 1. */
    cancel?: number;
    /** How far a held press has slid up toward the lock, 0 to 1. */
    lock?: number;
    elapsed: Temporal.Duration;
    /** Time left before the limit, shown while locked in the last minute. */
    left: Temporal.Duration;
    /** The live input level, 0 to 1. */
    level?: number;
    /** The live waveform, oldest first, each 0 to 1. */
    bars?: readonly number[];
    /** The bin animation of a recording slid away. */
    binning?: boolean;
    /** "Hold to record, release to send", after a tap with a finger. */
    hint?: TextContent | undefined;
    disabled?: boolean;
    disabledReason?: TextContent | undefined;
    /** Stories: hold the animations at this many milliseconds in. */
    frozenAt?: number | undefined;
    /** A locked recording is paused. */
    paused?: boolean;
    /** The source can pause: show Pause and Resume. */
    canPause?: boolean;
    onDiscard: () => void;
    onSend: () => void;
    onPause?: (() => void) | undefined;
    onResume?: (() => void) | undefined;
    /** The mic. The controller listens to its pointer events. */
    button?: HTMLButtonElement | undefined;
    /** The send button of a locked recording, for focus. */
    sendButton?: HTMLButtonElement | undefined;
  }

  let {
    phase,
    cancel = 0,
    lock = 0,
    elapsed,
    left,
    level = 0,
    bars = [],
    binning = false,
    hint,
    disabled = false,
    disabledReason,
    frozenAt,
    paused = false,
    canPause = false,
    onDiscard,
    onSend,
    onPause,
    onResume,
    button = $bindable(),
    sendButton = $bindable(),
  }: Props = $props();

  const messages = getMessagesContext();
  const look = useLook();

  let root = $state<HTMLElement>();
  let soft = $state<Spring>();
  let bouncy = $state<Spring>();

  // The springs are tokens; CSS has no spring easing, so they are sampled.
  $effect(() => {
    if (root === undefined) return;
    soft = readSpring(root, "default");
    bouncy = readSpring(root, "bouncy");
  });

  /** The time left shows once the limit is this close. */
  const LAST_MINUTE = Temporal.Duration.from({ minutes: 1 });

  const held = $derived(phase === "holding" || phase === "starting");
  const panel = $derived(phase !== "idle" || binning);
  const millis = (spring: Spring | undefined) => (spring === undefined ? undefined : `${spring.durationMs}ms`);
  const softMs = $derived(millis(soft));
  const bouncyMs = $derived(millis(bouncy));
  const freeze = $derived(frozenAt === undefined ? undefined : `${-frozenAt}ms`);
</script>

<span
  class="recorder"
  bind:this={root}
  data-phase={phase}
  data-look={look.value}
  data-frozen={frozenAt !== undefined || undefined}
  style:--rec-spring={soft?.easing}
  style:--rec-spring-full-ms={softMs}
  style:--rec-bounce={bouncy?.easing}
  style:--rec-bounce-full-ms={bouncyMs}
  style:--rec-delay={freeze}
  style:--rec-cancel-distance="{CANCEL_DISTANCE}px"
>
  {#if phase !== "locked"}
    <span class="mic" data-held={held || undefined}>
      {#if held}
        <span class="lock-pill" style:--lock={lock} role="img" aria-label={messages.resolve({ key: "feed.recorder.slideLock" })}>
          <span class="glyph"><Icon name="ui.lock" size="sm" /></span>
          <span class="chevron"><Icon name="ui.chevronDown" size="sm" /></span>
        </span>
      {/if}
      {#if hint !== undefined}
        <span class="hint-bubble" aria-hidden="true">
          <Text msg={hint} role="footnote" tone="inherit" />
        </span>
      {/if}
      <Pressable
        bind:element={button}
        label={{ key: "feed.recorder.mic" }}
        {disabled}
        {disabledReason}
        radius="pill"
      >
        <span class="mic-face" style:--dx="{-cancel * CANCEL_DISTANCE}px" style:--lock={lock}>
          <span class="halo" style:--level={level} aria-hidden="true"></span>
          <span class="mic-icon"><Icon name="feed.mic" size="md" /></span>
        </span>
      </Pressable>
    </span>
  {/if}

  {#if panel}
    <div
      class="panel"
      role="group"
      aria-label={messages.resolve({ key: "feed.recorder.panel" })}
      data-phase={phase}
      data-binning={binning || undefined}
    >
      {#if binning}
        <span class="bin" aria-hidden="true">
          <span class="bin-mic"><Icon name="feed.mic" size="md" /></span>
          <svg class="bin-can" viewBox="0 0 24 24">
            <g class="bin-lid"><path d="M4 7h16" /><path d="M9 7V4h6v3" /></g>
            <path d="M6 7l1 13h10l1-13" />
          </svg>
        </span>
      {:else}
        {#if phase === "locked"}
          <div class="track rise">
            <span class="status">
              <span class="dot" data-paused={paused || undefined} aria-hidden="true"></span>
              <span class="timer" role="timer" aria-label={messages.resolve({ key: "feed.recorder.elapsed", params: { elapsed } })}>
                <Text msg={{ key: "feed.recorder.timer", params: { elapsed } }} role="timerS" tone="inherit" numeric />
              </span>
            </span>
            <span class="wave" aria-hidden="true">
              {#each bars as bar, i (i)}
                <span class="bar" style:--h={bar}></span>
              {/each}
            </span>
            {#if Temporal.Duration.compare(left, LAST_MINUTE) <= 0}
              <span class="left">
                <Text msg={{ key: "feed.recorder.left", params: { left } }} role="caption" tone="secondary" numeric />
              </span>
            {/if}
          </div>
          <div class="controls rise">
            <IconButton icon="feed.trash" label={{ key: "feed.recorder.cancel" }} onPress={onDiscard} />
            {#if canPause}
              <!-- One button that changes, so focus stays on it. -->
              <IconButton
                icon={paused ? "feed.mic" : "feed.pause"}
                variant={paused ? "tonal" : "standard"}
                label={paused ? { key: "feed.recorder.resume" } : { key: "feed.recorder.pause" }}
                onPress={() => (paused ? onResume?.() : onPause?.())}
              />
            {/if}
            <span class="send">
              <IconButton bind:element={sendButton} icon="feed.send" variant="filled" size="lg" label={{ key: "feed.recorder.send" }} onPress={onSend} />
            </span>
          </div>
        {:else}
          <span class="enter status">
            <span class="dot" aria-hidden="true"></span>
            <span class="timer" role="timer" aria-label={messages.resolve({ key: "feed.recorder.elapsed", params: { elapsed } })}>
              <Text msg={{ key: "feed.recorder.timer", params: { elapsed } }} role="timerS" tone="inherit" numeric />
            </span>
          </span>
          <span class="slide" style:--cancel={cancel}>
            <span class="back"><Icon name="ui.chevronRight" size="sm" mirrorInRtl={false} /></span>
            <Text msg={{ key: "feed.recorder.slideCancel" }} role="label" tone="inherit" />
          </span>
        {/if}
      {/if}
    </div>
  {/if}
</span>

<style>
  .recorder {
    display: contents;
    /* Movement follows the springs; reduced motion makes it instant below. */
    --rec-ms: var(--rec-spring-full-ms, 0ms);
    --rec-bounce-ms: var(--rec-bounce-full-ms, 0ms);
    --rec-bin-ms: 1000ms;
  }

  :global([data-motion="reduced"]) .recorder {
    --rec-ms: 0ms;
    --rec-bounce-ms: 0ms;
  }

  @media (prefers-reduced-motion: reduce) {
    :global([data-motion="system"]) .recorder {
      --rec-ms: 0ms;
      --rec-bounce-ms: 0ms;
    }
  }

  .mic {
    position: relative;
    display: inline-flex;
    border-radius: var(--wp-radius-pill);
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
    -webkit-touch-callout: none;
    --wp-pressable-fg: var(--wp-sys-text-primary);
  }

  .mic[data-held] {
    z-index: 2;
  }

  .mic :global(.pressable) {
    touch-action: none;
  }

  .mic-face {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-inline-size: var(--wp-size-target-min);
    min-block-size: var(--wp-size-target-min);
    border-radius: var(--wp-radius-pill);
    color: var(--wp-sys-text-secondary);
    transition:
      transform var(--rec-bounce-ms) var(--rec-bounce, ease),
      background-color var(--wp-motion-duration-fast),
      color var(--wp-motion-duration-fast);
  }

  .mic-icon {
    position: relative;
    display: inline-flex;
  }

  /* Held: the mic swells into a red disc under the finger and follows it. */
  .mic[data-held] .mic-face {
    background: var(--wp-sys-status-danger-fg);
    color: var(--wp-sys-surface-base);
    /* Up only a little: the lock pill rises faster, so they never touch. */
    transform: translate(var(--dx), calc(var(--lock) * var(--rec-mic-rise) * -1)) scale(1.45);
    transition:
      transform var(--rec-ms) var(--rec-spring, ease),
      background-color var(--wp-motion-duration-fast),
      color var(--wp-motion-duration-fast);
  }

  .mic[data-held] .mic-face:dir(rtl) {
    transform: translate(calc(var(--dx) * -1), calc(var(--lock) * var(--rec-mic-rise) * -1)) scale(1.45);
  }

  /* The input level, as a ring that breathes around the disc. */
  .halo {
    position: absolute;
    inset: 0;
    border-radius: inherit;
    background: var(--wp-sys-status-danger-fg);
    opacity: 0;
    transform: scale(1);
  }

  .mic[data-held] .halo {
    opacity: 0.22;
    transform: scale(calc(1 + var(--level) * 0.55));
    transition: transform 90ms linear;
  }

  /* The lock pill: slim and translucent, a lock over a chevron. Its top
     stays put while its bottom rises faster than the mic, so it shrinks
     upward into the lock and fades, and never meets the disc. */
  .mic {
    --rec-mic-rise: var(--wp-space-400);
    --rec-pill-gap: var(--wp-space-400);
    --rec-pill-height: calc(var(--wp-size-target-min) * 1.9);
    --rec-pill-shrink: calc(var(--wp-size-target-min) * 1.05);
  }

  .lock-pill {
    position: absolute;
    inset-block-end: calc(100% + var(--rec-pill-gap) + var(--lock) * var(--rec-pill-shrink));
    inset-inline-start: 50%;
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-050);
    align-items: center;
    box-sizing: border-box;
    inline-size: calc(var(--wp-size-target-min) * 0.8);
    block-size: calc(var(--rec-pill-height) - var(--lock) * var(--rec-pill-shrink));
    padding-block-start: var(--wp-space-200);
    overflow: hidden;
    border-radius: var(--wp-radius-pill);
    background: color-mix(in srgb, var(--wp-sys-surface-raised) 78%, transparent);
    color: color-mix(in srgb, var(--wp-sys-text-secondary), var(--wp-accent) calc(var(--lock) * 100%));
    box-shadow:
      var(--wp-elevation-1-shadow),
      inset 0 0 0 var(--wp-border-frame-chip) color-mix(in srgb, var(--wp-sys-border-default) 45%, transparent);
    backdrop-filter: blur(12px);
    -webkit-backdrop-filter: blur(12px);
    opacity: calc(1 - max(0, var(--lock) - 0.7) * 2);
    translate: -50% 0;
    transform-origin: 50% 0;
    animation: pill-rise var(--rec-ms) var(--rec-spring, ease) var(--rec-delay, 120ms) both;
  }

  .lock-pill:dir(rtl) {
    translate: 50% 0;
  }

  .glyph,
  .chevron {
    display: inline-flex;
    flex: none;
  }

  .glyph {
    transform: scale(calc(1 + var(--lock) * 0.15));
  }

  .chevron {
    opacity: calc(1 - var(--lock) * 2);
    rotate: 180deg;
    animation: nudge 1.2s var(--wp-motion-easing-standard) infinite;
  }

  @keyframes pill-rise {
    from {
      opacity: 0;
      transform: translateY(30%) scale(0.7);
    }
  }

  @keyframes nudge {
    0%,
    100% {
      transform: translateY(0);
    }
    50% {
      transform: translateY(-3px);
    }
  }

  /* "Hold to record, release to send": a bubble above the mic. */
  .hint-bubble {
    position: absolute;
    inset-block-end: calc(100% + var(--wp-space-200));
    inset-inline-end: 0;
    z-index: 3;
    padding: var(--wp-space-200) var(--wp-space-300);
    border-radius: var(--wp-radius-md);
    background: var(--wp-sys-surface-inverse);
    color: var(--wp-sys-text-inverse);
    white-space: nowrap;
    box-shadow: var(--wp-elevation-2-shadow);
    pointer-events: none;
    animation: bubble var(--rec-ms) var(--rec-spring, ease) var(--rec-delay, 0ms) both;
  }

  @keyframes bubble {
    from {
      opacity: 0;
      transform: translateY(6px) scale(0.92);
    }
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
    border-radius: inherit;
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

  /* Locked: two rows that grow up from the field over what is above it. */
  .panel[data-phase="locked"] {
    inset: auto 0 0;
    flex-direction: column;
    gap: var(--wp-space-200);
    align-items: stretch;
    padding: var(--wp-space-200);
    border-radius: var(--wp-radius-lg);
    box-shadow: var(--wp-elevation-2-shadow);
  }

  .track {
    display: flex;
    gap: var(--wp-space-300);
    align-items: center;
    min-block-size: var(--wp-size-target-min);
    padding-inline: var(--wp-space-400);
    border-radius: var(--wp-radius-pill);
    background: var(--wp-sys-surface-raised);
  }

  .track .status {
    display: inline-flex;
    flex: none;
    gap: var(--wp-space-200);
    align-items: center;
  }

  .left {
    flex: none;
  }

  .controls {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  /* Paused: the dot stops and greys, the waveform stands still. */
  .dot[data-paused] {
    background: var(--wp-sys-text-tertiary);
    animation: none;
  }

  /* Each part of the panel slides in from the mic's side on the spring. */
  .enter,
  .slide {
    display: inline-flex;
    flex: none;
    align-items: center;
    animation: enter var(--rec-ms) var(--rec-spring, ease) var(--rec-delay, 0ms) both;
  }

  @keyframes enter {
    from {
      opacity: 0;
      transform: translateX(24px);
    }
  }

  .status {
    gap: var(--wp-space-200);
  }

  .dot {
    flex: none;
    inline-size: var(--wp-space-300);
    block-size: var(--wp-space-300);
    border-radius: var(--wp-radius-pill);
    background: var(--wp-sys-status-danger-fg);
    animation: pulse 1s var(--wp-motion-easing-standard) infinite alternate;
  }

  @keyframes pulse {
    from {
      opacity: 1;
      transform: scale(1);
    }
    to {
      opacity: 0.25;
      transform: scale(0.8);
    }
  }

  .slide {
    gap: var(--wp-space-050);
    margin-inline-start: auto;
    color: var(--wp-sys-text-secondary);
    translate: calc(var(--cancel) * -1 * var(--rec-cancel-distance)) 0;
    /* It fades from the cancel side as it slides, as if into the edge. */
    --fade: linear-gradient(
      to right,
      transparent calc(var(--cancel) * 130% - 30%),
      currentColor calc(var(--cancel) * 130%)
    );
    mask-image: var(--fade);
  }

  .slide:dir(rtl) {
    translate: calc(var(--cancel) * var(--rec-cancel-distance)) 0;
    --fade: linear-gradient(
      to left,
      transparent calc(var(--cancel) * 130% - 30%),
      currentColor calc(var(--cancel) * 130%)
    );
  }

  .back {
    display: inline-flex;
    transform: scaleX(-1);
  }

  .back:dir(rtl) {
    transform: none;
  }

  /* The live waveform: one bar per level report, the newest at the end. */
  .wave {
    display: flex;
    flex: 1;
    gap: 2px;
    align-items: center;
    justify-content: flex-end;
    min-inline-size: 0;
    block-size: var(--wp-space-600);
    overflow: hidden;
  }

  .bar {
    flex: none;
    inline-size: 3px;
    block-size: calc(var(--h) * 100%);
    border-radius: var(--wp-radius-pill);
    background: var(--wp-sys-text-secondary);
  }

  .bar:last-child {
    background: var(--wp-sys-status-danger-fg);
  }

  /* Locked: the rows rise into place on the spring, Send with a bounce. */
  .rise {
    animation: rise var(--rec-ms) var(--rec-spring, ease) var(--rec-delay, 0ms) both;
  }

  .controls.rise {
    animation-delay: calc(var(--rec-delay, 0ms) + 40ms);
  }

  @keyframes rise {
    from {
      opacity: 0;
      transform: translateY(12px);
    }
  }

  .send {
    display: inline-flex;
    animation: pop var(--rec-bounce-ms) var(--rec-bounce, ease) calc(var(--rec-delay, 0ms) + 80ms) both;
  }

  @keyframes pop {
    from {
      opacity: 0;
      transform: scale(0.6);
    }
  }

  /* The bin: the mic leaps, turns and drops into a bin that rises to catch
     it, the lid shuts and the bin sinks. */
  /* As wide as the dot, so the mic lifts from where the dot was. */
  .bin {
    position: relative;
    display: inline-flex;
    flex: none;
    inline-size: var(--wp-space-300);
    block-size: 100%;
    align-items: center;
    justify-content: center;
  }

  .bin-mic {
    position: absolute;
    display: inline-flex;
    color: var(--wp-sys-status-danger-fg);
    animation: bin-mic var(--rec-bin-ms) var(--wp-motion-easing-standard) var(--rec-delay, 0ms) both;
  }

  .bin-can {
    position: absolute;
    inline-size: calc(var(--wp-size-icon-md) * 1.5);
    block-size: calc(var(--wp-size-icon-md) * 1.5);
    max-inline-size: none;
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
    color: var(--wp-sys-text-secondary);
    animation: bin-can var(--rec-bin-ms) var(--wp-motion-easing-standard) var(--rec-delay, 0ms) both;
  }

  .bin-lid {
    transform-box: view-box;
    transform-origin: 4px 7px;
    animation: bin-lid var(--rec-bin-ms) var(--wp-motion-easing-standard) var(--rec-delay, 0ms) both;
  }

  /* The mic lifts and turns over (0-35%), drops into the open bin (35-60%);
     the lid shuts (60-70%) and the bin sinks (80-100%). */
  @keyframes bin-mic {
    0% {
      opacity: 1;
      transform: translateY(0) rotate(0) scale(1);
      animation-timing-function: cubic-bezier(0.2, 0.7, 0.4, 1);
    }
    35% {
      transform: translateY(-56px) rotate(200deg) scale(1);
      animation-timing-function: cubic-bezier(0.6, 0, 0.8, 0.4);
    }
    58% {
      opacity: 1;
      transform: translateY(0) rotate(360deg) scale(0.7);
    }
    62%,
    100% {
      opacity: 0;
      transform: translateY(6px) rotate(360deg) scale(0.5);
    }
  }

  @keyframes bin-can {
    0%,
    15% {
      opacity: 0;
      transform: translateY(32px);
    }
    32%,
    80% {
      opacity: 1;
      transform: translateY(2px);
    }
    100% {
      opacity: 0;
      transform: translateY(36px);
    }
  }

  @keyframes bin-lid {
    0%,
    25% {
      transform: rotate(0);
    }
    35%,
    56% {
      transform: rotate(-40deg);
    }
    66%,
    100% {
      transform: rotate(0);
    }
  }

  /* Stories hold the animations at one moment. */
  .recorder[data-frozen] :global(*) {
    animation-play-state: paused !important;
  }

  .recorder[data-frozen] .dot,
  .recorder[data-frozen] .chevron {
    animation: none;
  }

  /* Reduced motion: nothing pulses, nudges or enters. */
  :global([data-motion="reduced"]) .recorder :global(*) {
    animation: none !important;
  }

  @media (prefers-reduced-motion: reduce) {
    :global([data-motion="system"]) .recorder :global(*) {
      animation: none !important;
    }
  }
</style>
