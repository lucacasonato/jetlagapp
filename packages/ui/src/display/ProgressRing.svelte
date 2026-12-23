<!--
  Determinate progress as a ring (04 §5.3): hold-to-confirm, deadlines and
  uploads in small places. Same role, name and spoken value as ProgressBar.
  Content in the middle (a time, a count) goes in `children` and is the
  caller's text. Without a `value` it is indeterminate.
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

  const messages = getMessagesContext();
  const ratio = $derived(
    value === undefined ? undefined : Math.min(1, Math.max(0, value / max)),
  );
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
  data-thickness={thickness}
  data-size={size}
  data-indeterminate={value === undefined || undefined}
  style:--wp-progress={ratio}
>
  <svg class="svg" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <circle class="track" cx="12" cy="12" r="10" />
    <circle class="arc" cx="12" cy="12" r="10" pathLength="100" />
  </svg>
  {#if children !== undefined}
    <span class="center">{@render children()}</span>
  {/if}
</div>

<style>
  .ring {
    --size: var(--wp-size-icon-lg);
    --stroke: 3;
    --fill: var(--wp-accent);
    position: relative;
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    inline-size: var(--size);
    block-size: var(--size);
  }

  .ring[data-size="sm"] {
    --size: var(--wp-size-icon-md);
  }

  .ring[data-size="md"] {
    --size: var(--wp-size-icon-lg);
  }

  .ring[data-size="lg"] {
    --size: var(--wp-size-icon-xl);
  }

  .ring[data-size="xl"] {
    --size: var(--wp-size-avatar-xl);
  }

  .ring[data-thickness="thin"] {
    --stroke: 1.5;
  }

  .ring[data-thickness="thick"] {
    --stroke: 5;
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
    stroke: var(--wp-sys-surface-sunken);
  }

  .arc {
    stroke: var(--fill);
    stroke-linecap: round;
    stroke-dasharray: calc(var(--wp-progress, 0) * 100) 100;
    transition: stroke-dasharray var(--wp-motion-duration-base) var(--wp-motion-easing-standard);
  }

  .ring[data-indeterminate] .arc {
    stroke-dasharray: 28 100;
    animation: turn calc(var(--wp-motion-duration-deliberate) * 4) linear infinite;
    transform-origin: center;
  }

  .center {
    position: relative;
  }

  @keyframes turn {
    to {
      transform: rotate(1turn);
    }
  }
</style>
