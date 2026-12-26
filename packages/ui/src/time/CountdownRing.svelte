<!--
  The ring round the digits of a large Countdown. It fills the box of its
  parent, measures it and draws a circle in it, so it always encloses the
  digits whatever their width. The stroke is a fixed width, drawn inside the
  box. The colours come from the Countdown (`--arc`, and the text colour for
  the track).
-->
<script lang="ts">
  interface Props {
    /** 0 to 1. */
    progress: number;
    /** Stroke width in px. */
    stroke: number;
  }

  const { progress, stroke }: Props = $props();

  let side = $state(0);
  const radius = $derived(Math.max(0, (side - stroke) / 2));
</script>

<span class="ring" bind:clientWidth={side}>
  <svg
    viewBox="0 0 {side} {side}"
    aria-hidden="true"
    focusable="false"
    style:--wp-progress={progress}
    style:--stroke="{stroke}px"
  >
    <circle class="track" cx={side / 2} cy={side / 2} r={radius} />
    <circle class="arc" cx={side / 2} cy={side / 2} r={radius} pathLength="100" />
  </svg>
</span>

<style>
  .ring {
    position: absolute;
    inset: 0;
  }

  svg {
    inline-size: 100%;
    block-size: 100%;
    transform: rotate(-90deg);
    fill: none;
    stroke-width: var(--stroke);
  }

  svg:dir(rtl) {
    transform: rotate(-90deg) scaleY(-1);
  }

  .track {
    stroke: color-mix(in srgb, currentColor 14%, transparent);
  }

  .arc {
    stroke: var(--arc, var(--wp-accent));
    stroke-linecap: round;
    stroke-dasharray: calc(var(--wp-progress) * 100) 100;
  }

  /* Paused: the track is dashed, as the hatch of the frame is. */
  :global(.countdown[data-state="paused"]) .track {
    stroke-dasharray: 3 3;
  }
</style>
