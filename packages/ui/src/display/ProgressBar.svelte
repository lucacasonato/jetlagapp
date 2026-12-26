<!--
  Progress as a bar (04 §5.3): uploads, deadlines, and the load of a known
  area or page (a map, a list), where the bar shows the place the content
  will take. A small inline wait is a Spinner instead. The bar has the
  `progressbar` role with a name and, when given, a spoken value
  (`valueText`, such as "60 percent"). Without a `value` it is indeterminate.
  A label above the bar is the caller's to draw, because a bar that fills in
  colour alone says nothing: give it text.

  iOS: a slim bar with round ends on a quiet track, as UIProgressView is.
  Android: Material 3, with a gap between the filled part and the track and a
  stop dot at the end of the track, which goes when the bar is full. The
  indeterminate bar is two bars that run inside the track and never past it.
  Web: a bar that is a little thicker, on a quiet track.
-->
<script lang="ts">
  import { getMessagesContext } from "../context/messages.ts";
  import { getThemeContext } from "../context/theme.ts";
  import type { TextContent } from "../msg.ts";

  interface Props {
    /** Omit for indeterminate. */
    value?: number | undefined;
    max?: number;
    tone?: "accent" | "success" | "warning" | "danger";
    thickness?: "thin" | "regular" | "thick";
    /** Names the bar. */
    label: TextContent;
    /** Spoken value, formatted by the caller. */
    valueText?: TextContent | undefined;
  }

  const {
    value,
    max = 100,
    tone = "accent",
    thickness = "regular",
    label,
    valueText,
  }: Props = $props();

  const messages = getMessagesContext();
  const theme = getThemeContext();
  const ratio = $derived(
    value === undefined ? undefined : Math.min(1, Math.max(0, value / max)),
  );
  const complete = $derived(ratio !== undefined && ratio >= 0.98);
</script>

<div
  class="progress"
  role="progressbar"
  aria-label={messages.resolve(label)}
  aria-valuemin={0}
  aria-valuemax={max}
  aria-valuenow={value}
  aria-valuetext={valueText === undefined ? undefined : messages.resolve(valueText)}
  data-tone={tone}
  data-thickness={thickness}
  data-look={theme.look}
  data-indeterminate={value === undefined || undefined}
  data-complete={complete || undefined}
  style:--wp-progress={ratio}
>
  {#if ratio === undefined}
    <span class="run">
      <span class="bar primary"></span>
      <span class="bar secondary"></span>
    </span>
  {:else}
    <span class="track"><span class="stop"></span></span>
    <span class="fill"></span>
  {/if}
</div>

<style>
  .progress {
    --thickness: var(--wp-space-200);
    --gap: var(--wp-space-100);
    --fill: var(--wp-accent);
    --track: color-mix(in srgb, var(--wp-sys-text-primary) 14%, transparent);
    position: relative;
    box-sizing: border-box;
    inline-size: 100%;
    block-size: var(--thickness);
    border-radius: var(--wp-radius-pill);
  }

  .progress[data-tone="success"] {
    --fill: var(--wp-sys-status-success-fg);
  }

  .progress[data-tone="warning"] {
    --fill: var(--wp-sys-status-warning-fg);
  }

  .progress[data-tone="danger"] {
    --fill: var(--wp-sys-status-danger-fg);
  }

  /* iOS and web: one rounded track, and the filled part inside it. */
  .progress[data-look="ios"] {
    --thickness: var(--wp-space-100);
  }

  .progress[data-look="ios"][data-thickness="thin"] {
    --thickness: var(--wp-space-050);
  }

  .progress[data-look="ios"][data-thickness="thick"] {
    --thickness: calc(var(--wp-space-100) * 1.5);
  }

  .progress[data-look="web"][data-thickness="thin"] {
    --thickness: var(--wp-space-100);
  }

  .progress[data-look="web"][data-thickness="thick"] {
    --thickness: var(--wp-space-300);
  }

  .progress[data-look="android"] {
    --thickness: var(--wp-space-100);
  }

  .progress[data-look="android"][data-thickness="thin"] {
    --thickness: var(--wp-space-050);
  }

  .progress[data-look="android"][data-thickness="thick"] {
    --thickness: var(--wp-space-200);
  }

  .progress:not([data-look="android"]),
  .progress[data-indeterminate] {
    overflow: hidden;
    background: var(--track);
  }

  .track {
    position: absolute;
    inset-block: 0;
    inset-inline-end: 0;
    inset-inline-start: 0;
    display: flex;
    align-items: center;
    justify-content: flex-end;
    overflow: hidden;
    border-radius: inherit;
  }

  .stop {
    display: none;
  }

  .fill {
    position: absolute;
    inset-block: 0;
    inset-inline-start: 0;
    inline-size: calc(var(--wp-progress, 0) * 100%);
    border-radius: inherit;
    background: var(--fill);
    transition: inline-size var(--wp-motion-duration-slow) var(--wp-motion-easing-standard);
  }

  /* Android: the track starts after a gap, and ends in a stop dot. */
  .progress[data-look="android"]:not([data-indeterminate]) .track {
    inset-inline-start: calc(
      var(--wp-progress, 0) * 100% + min(1, var(--wp-progress, 0) * 1000) * var(--gap)
    );
    background: color-mix(in srgb, var(--fill) 24%, transparent);
    transition: inset-inline-start var(--wp-motion-duration-slow) var(--wp-motion-easing-standard);
  }

  .progress[data-look="android"] .stop {
    display: block;
    flex: none;
    inline-size: var(--thickness);
    block-size: var(--thickness);
    border-radius: 50%;
    background: var(--fill);
  }

  .progress[data-complete] .track {
    display: none;
  }

  .progress[data-complete] .fill {
    inline-size: 100%;
  }

  .progress[data-look="android"][data-indeterminate] {
    background: color-mix(in srgb, var(--fill) 24%, transparent);
  }

  /* Indeterminate: the bars run inside the track, which clips them. */
  .run {
    position: absolute;
    inset: 0;
  }

  .progress:dir(rtl) .run {
    scale: -1 1;
  }

  .bar {
    position: absolute;
    inset-block: 0;
    inset-inline-start: 0;
    inline-size: 100%;
    border-radius: inherit;
    background: var(--fill);
    transform-origin: left center;
    animation-duration: calc(var(--wp-motion-duration-deliberate) * 4.2);
    animation-iteration-count: infinite;
  }

  .secondary {
    display: none;
  }

  .progress[data-look="android"] .primary {
    animation-name: primary-run;
    animation-timing-function: linear;
  }

  .progress[data-look="android"] .secondary {
    display: block;
    animation-name: secondary-run;
    animation-timing-function: linear;
  }

  /* iOS and web have one segment that slides across and comes round again. */
  .progress:not([data-look="android"]) .primary {
    inline-size: 40%;
    animation-name: slide;
    animation-timing-function: ease-in-out;
    animation-duration: calc(var(--wp-motion-duration-deliberate) * 3);
  }

  @keyframes slide {
    from {
      transform: translateX(-100%);
    }
    to {
      transform: translateX(250%);
    }
  }

  /* Material 3's two bars: each one runs from the start and grows, then
     shortens as it reaches the end. */
  @keyframes primary-run {
    0% {
      transform: translateX(0) scaleX(0.08);
      animation-timing-function: cubic-bezier(0.5, 0, 0.7, 0.5);
    }
    36% {
      transform: translateX(0) scaleX(0.08);
      animation-timing-function: cubic-bezier(0.3, 0.38, 0.55, 0.96);
    }
    59% {
      transform: translateX(84%) scaleX(0.66);
      animation-timing-function: cubic-bezier(0.06, 0.11, 0.6, 1);
    }
    100% {
      transform: translateX(200%) scaleX(0.08);
    }
  }

  @keyframes secondary-run {
    0% {
      transform: translateX(0) scaleX(0.08);
      animation-timing-function: cubic-bezier(0.15, 0, 0.52, 0.41);
    }
    25% {
      transform: translateX(38%) scaleX(0.46);
      animation-timing-function: cubic-bezier(0.31, 0.28, 0.8, 0.73);
    }
    48% {
      transform: translateX(84%) scaleX(0.73);
      animation-timing-function: cubic-bezier(0.4, 0.63, 0.6, 0.9);
    }
    100% {
      transform: translateX(160%) scaleX(0.08);
    }
  }
</style>
