<!--
  Determinate progress as a bar (04 §5.3): uploads and deadlines. The bar
  has the `progressbar` role with a name and, when given, a spoken value
  (`valueText`, such as "60 percent"). Without a `value` it is indeterminate.
  A label above the bar is the caller's to draw, because a bar that fills in
  colour alone says nothing: give it text.

  Android look: a gap and a stop dot at the end of the track.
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
  style:--wp-progress={ratio}
>
  <span class="fill"></span>
</div>

<style>
  .progress {
    --thickness: var(--wp-space-200);
    position: relative;
    box-sizing: border-box;
    inline-size: 100%;
    block-size: var(--thickness);
    overflow: hidden;
    border-radius: var(--wp-radius-pill);
    background: var(--wp-sys-surface-sunken);
    box-shadow: inset 0 0 0 var(--wp-border-frame-chip) var(--wp-sys-border-subtle);
    --fill: var(--wp-accent);
  }

  .progress[data-thickness="thin"] {
    --thickness: var(--wp-space-100);
  }

  .progress[data-thickness="thick"] {
    --thickness: var(--wp-space-300);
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

  .fill {
    position: absolute;
    inset-block: 0;
    inset-inline-start: 0;
    inline-size: calc(var(--wp-progress, 0) * 100%);
    border-radius: inherit;
    background: var(--fill);
    transition: inline-size var(--wp-motion-duration-base) var(--wp-motion-easing-standard);
  }

  .progress[data-indeterminate] .fill {
    inline-size: 40%;
    animation: slide calc(var(--wp-motion-duration-deliberate) * 4) ease-in-out infinite;
  }

  /* Android: the track has a gap before the end, and a dot at the end. */
  .progress[data-look="android"] {
    overflow: visible;
    background: color-mix(in srgb, var(--fill) 24%, transparent);
    box-shadow: none;
  }

  .progress[data-look="android"]::after {
    content: "";
    position: absolute;
    inset-block: 0;
    inset-inline-end: 0;
    inline-size: var(--thickness);
    border-radius: 50%;
    background: var(--fill);
  }

  @keyframes slide {
    from {
      inset-inline-start: -40%;
    }
    to {
      inset-inline-start: 100%;
    }
  }
</style>
