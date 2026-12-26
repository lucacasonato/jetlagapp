<!--
  Determinate progress as a ring (04 §5.3): hold-to-confirm, deadlines and
  uploads in small places. Same role, name and spoken value as ProgressBar.
  Content in the middle (a time, a count) goes in `children` and is the
  caller's text: it wraps inside the ring, so keep it short. Without a
  `value` it is indeterminate.

  The stroke is drawn inside the ring's box, so it is never clipped and has
  the same width all the way round. Its width follows the size: a small ring
  has a fine line and a large one a calmer line, not a scaled one.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import type { TextContent } from "../msg.ts";

  interface Props {
    value?: number | undefined;
    max?: number;
    tone?: "accent" | "success" | "warning" | "danger";
    thickness?: "thin" | "regular" | "thick";
    size?: "sm" | "md" | "lg" | "xl";
    label: TextContent;
    valueText?: TextContent | undefined;
    children?: Snippet | undefined;
  }

  const {
    value,
    max = 100,
    tone = "accent",
    thickness = "regular",
    size = "lg",
    label,
    valueText,
    children,
  }: Props = $props();

  // The side of each size in px (the icon and avatar size tokens), and the
  // stroke of each thickness at that size.
  const SIDE = { sm: 24, md: 32, lg: 48, xl: 96 } as const;
  const STROKE = {
    sm: { thin: 2, regular: 3, thick: 4 },
    md: { thin: 2, regular: 3, thick: 4 },
    lg: { thin: 3, regular: 4, thick: 6 },
    xl: { thin: 4, regular: 6, thick: 8 },
  } as const;

  const messages = getMessagesContext();
  const ratio = $derived(
    value === undefined ? undefined : Math.min(1, Math.max(0, value / max)),
  );
  const side = $derived(SIDE[size]);
  const stroke = $derived(STROKE[size][thickness]);
  const radius = $derived((side - stroke) / 2);
</script>

<div
  class="ring"
  role="progressbar"
  aria-label={messages.resolve(label)}
  aria-valuemin={0}
  aria-valuemax={max}
  aria-valuenow={value}
  aria-valuetext={valueText === undefined ? undefined : messages.resolve(valueText)}
  data-tone={tone}
  data-size={size}
  data-indeterminate={value === undefined || undefined}
  data-empty={ratio === 0 || undefined}
  style:--side="{side}px"
  style:--stroke="{stroke}px"
  style:--wp-progress={ratio}
>
  <svg class="svg" viewBox="0 0 {side} {side}" aria-hidden="true" focusable="false">
    <circle class="track" cx={side / 2} cy={side / 2} r={radius} />
    <circle class="arc" cx={side / 2} cy={side / 2} r={radius} pathLength="100" />
  </svg>
  {#if children !== undefined}
    <span class="center">{@render children()}</span>
  {/if}
</div>

<style>
  .ring {
    --fill: var(--wp-accent);
    position: relative;
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    inline-size: var(--side);
    block-size: var(--side);
  }

  .ring[data-tone="success"] {
    --fill: var(--wp-sys-status-success-fg);
  }

  .ring[data-tone="warning"] {
    --fill: var(--wp-sys-status-warning-fg);
  }

  .ring[data-tone="danger"] {
    --fill: var(--wp-sys-status-danger-fg);
  }

  .svg {
    position: absolute;
    inset: 0;
    inline-size: 100%;
    block-size: 100%;
    fill: none;
    stroke-width: var(--stroke);
    transform: rotate(-90deg);
  }

  .ring:dir(rtl) .svg {
    transform: rotate(-90deg) scaleY(-1);
  }

  .track {
    stroke: color-mix(in srgb, var(--wp-sys-text-primary) 14%, transparent);
  }

  .arc {
    stroke: var(--fill);
    stroke-linecap: round;
    stroke-dasharray: calc(var(--wp-progress, 0) * 100) 100;
    transition: stroke-dasharray var(--wp-motion-duration-slow) var(--wp-motion-easing-standard);
  }

  /* A round cap on a length of nothing is a dot: at zero, draw nothing. */
  .ring[data-empty] .arc {
    display: none;
  }

  .ring[data-indeterminate] .arc {
    stroke-dasharray: 28 100;
    animation: turn calc(var(--wp-motion-duration-deliberate) * 4) linear infinite;
    transform-origin: center;
  }

  /* The middle: inside the stroke, with room to breathe, text wraps. */
  .center {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    max-inline-size: 70%;
    text-align: center;
    text-wrap: balance;
  }

  @keyframes turn {
    to {
      transform: rotate(1turn);
    }
  }
</style>
