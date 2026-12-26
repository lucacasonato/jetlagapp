<!--
  Indeterminate loading for a small wait (04 §5.3): inside a button, in a pull
  to refresh, beside a line of text. It has the `status` role and the text
  "Loading" (or `label`), so a screen reader announces it when it appears.
  `decorative` drops both, for a spinner inside a control that already says it
  is busy.

  Spinner or bar: a wait for a known area or page (a map, a list, an upload)
  is a ProgressBar, which shows where the page will be and how far it is. A
  spinner is for the small inline waits only.

  iOS: twelve ticks that fade behind the leading one and step round, at every
  size. Android: the Material arc, which grows and shrinks as it turns. Web: an
  arc on a faint ring. With reduced motion it stops turning and stays a static
  mark (the motion tokens are zero). `tone="inherit"` takes the text colour of the parent (buttons).
-->
<script lang="ts">
  import VisuallyHidden from "../a11y/VisuallyHidden.svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import { useLook } from "../context/look.ts";
  import type { TextContent } from "../msg.ts";

  interface Props {
    size?: "sm" | "md" | "lg" | "xl";
    label?: TextContent | undefined;
    tone?: "accent" | "inherit";
    decorative?: boolean;
  }

  const { size = "md", label, tone = "accent", decorative = false }: Props = $props();

  const messages = getMessagesContext();
  const look = useLook();

  // The ticks of the iOS indicator: from the leading tick, each one fainter.
  const TICKS = Array.from({ length: 12 }, (_, index) => index);
</script>

<span
  class="spinner"
  role={decorative ? undefined : "status"}
  aria-hidden={decorative ? "true" : undefined}
  data-size={size}
  data-tone={tone}
  data-look={look.value}
>
  <svg class="svg" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    {#if look.value === "ios"}
      {#each TICKS as tick (tick)}
        <line
          class="tick"
          x1="12"
          y1="2.5"
          x2="12"
          y2="7"
          style:--tick={tick}
          transform="rotate({-tick * 30} 12 12)"
        />
      {/each}
    {:else}
      <circle class="track" cx="12" cy="12" r="9.5" />
      <circle class="arc" cx="12" cy="12" r="9.5" pathLength="100" />
    {/if}
  </svg>
  {#if !decorative}
    <VisuallyHidden>{label === undefined ? messages.ui.loading : messages.resolve(label)}</VisuallyHidden>
  {/if}
</span>

<style>
  .spinner {
    --size: var(--wp-size-icon-md);
    display: inline-flex;
    flex: none;
    inline-size: var(--size);
    block-size: var(--size);
    color: var(--wp-accent);
  }

  .spinner[data-tone="inherit"] {
    color: inherit;
  }

  .spinner[data-size="sm"] {
    --size: var(--wp-size-icon-sm);
  }

  .spinner[data-size="lg"] {
    --size: var(--wp-size-icon-lg);
  }

  .spinner[data-size="xl"] {
    --size: var(--wp-size-icon-xl);
  }

  .svg {
    inline-size: 100%;
    block-size: 100%;
    fill: none;
    stroke-width: 2.5;
    stroke-linecap: round;
    animation: turn calc(var(--wp-motion-duration-deliberate) * 2) linear infinite;
  }

  .track {
    stroke: color-mix(in srgb, currentColor 18%, transparent);
  }

  .arc {
    stroke: currentColor;
    stroke-dasharray: 25 200;
  }

  /* Android: the arc grows from a dot to three quarters and shrinks again
     while the whole ring turns. */
  .spinner[data-look="android"] .track {
    display: none;
  }

  .spinner[data-look="android"] .svg {
    animation-duration: calc(var(--wp-motion-duration-deliberate) * 3.25);
  }

  .spinner[data-look="android"] .arc {
    animation: arc calc(var(--wp-motion-duration-deliberate) * 2.75) cubic-bezier(0.4, 0, 0.2, 1) infinite;
  }

  /* iOS: twelve ticks, the whole ring stepping once a tick, each tick fainter
     than the one before. Fine ticks on the small sizes would vanish, so the
     stroke is a little heavier there. */
  .spinner[data-look="ios"] .svg {
    stroke-width: 2;
    stroke-linecap: round;
    animation: turn calc(var(--wp-motion-duration-deliberate) * 2) steps(12) infinite;
  }

  .spinner[data-look="ios"][data-size="sm"] .svg {
    stroke-width: 2.4;
  }

  .tick {
    stroke: currentColor;
    /* 1 for the leading tick down to 0.17 for the last. */
    opacity: calc(1 - var(--tick) * 0.075);
  }

  @keyframes turn {
    to {
      transform: rotate(1turn);
    }
  }

  /* The length is the share of the ring. The offset carries the tail round,
     so the arc runs out at the end of each cycle and a new one starts. */
  @keyframes arc {
    0% {
      stroke-dasharray: 1 200;
      stroke-dashoffset: 0;
    }
    50% {
      stroke-dasharray: 70 200;
      stroke-dashoffset: -25;
    }
    100% {
      stroke-dasharray: 70 200;
      stroke-dashoffset: -99;
    }
  }
</style>
