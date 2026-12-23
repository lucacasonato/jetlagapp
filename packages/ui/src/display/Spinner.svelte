<!--
  Indeterminate loading (04 §5.3). It has the `status` role and the text
  "Loading" (or `label`), so a screen reader announces it when it appears.
  iOS look: twelve ticks that step round. Android and web: an arc. With
  reduced motion it stops turning and stays a static mark.
-->
<script lang="ts">
  import VisuallyHidden from "../a11y/VisuallyHidden.svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import { getThemeContext } from "../context/theme.ts";
  import type { TextContent } from "../msg.ts";

  interface Props {
    size?: "sm" | "md" | "lg" | "xl";
    label?: TextContent | undefined;
  }

  const { size = "md", label }: Props = $props();

  const messages = getMessagesContext();
  const theme = getThemeContext();
</script>

<span class="spinner" role="status" data-size={size} data-look={theme.look}>
  <svg class="svg" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <circle class="track" cx="12" cy="12" r="9" />
    <circle class="arc" cx="12" cy="12" r="9" pathLength="100" />
  </svg>
  <VisuallyHidden>{label === undefined ? messages.ui.loading : messages.resolve(label)}</VisuallyHidden>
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
    stroke-width: 3;
    animation: turn calc(var(--wp-motion-duration-deliberate) * 4) linear infinite;
  }

  .track {
    stroke: color-mix(in srgb, currentColor 20%, transparent);
  }

  .arc {
    stroke: currentColor;
    stroke-linecap: round;
    stroke-dasharray: 28 100;
  }

  /* iOS: twelve ticks, stepping. */
  .spinner[data-look="ios"] .track {
    display: none;
  }

  .spinner[data-look="ios"] .svg {
    animation-timing-function: steps(12);
  }

  .spinner[data-look="ios"] .arc {
    stroke-linecap: butt;
    stroke-dasharray: 3 5.33;
    stroke-width: 4;
  }

  @keyframes turn {
    to {
      transform: rotate(1turn);
    }
  }
</style>
