<!--
  A brass coin in 3D, drawn at a pose from `CoinMotion`, seen from above the
  table: struck faces with a raised rim, a reeded edge that shows as it turns,
  a highlight that sweeps across with the turn, and a shadow that drifts away
  and softens as the coin rises towards the viewer. Fast spin blurs it a
  little. It is only a picture: the owner names it.
-->
<script lang="ts">
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import { coinLight, type CoinPose } from "./motion.ts";

  interface Props {
    pose: CoinPose;
  }

  const { pose }: Props = $props();
  const STRIPS = 36;
  const strips = Array.from({ length: STRIPS }, (_, i) => i);
  const light = $derived(coinLight(pose.flip));
  // Where the highlight sits across the face, -1 to 1, as the coin turns.
  const sheen = $derived(Math.sin((pose.flip * Math.PI) / 180));
  const blur = $derived(Math.min(2, Math.max(0, (pose.spin - 400) / 550)));
</script>

<span
  class="coin3d"
  aria-hidden="true"
  style:--lift={pose.lift}
  style:--flip={pose.flip}
  style:--tilt={pose.tilt}
  style:--light={light}
  style:--sheen={sheen}
  style:--blur={blur}
  style:--legible={pose.legible}
  style:--strips={STRIPS}
>
  <span class="shadow"></span>
  <span class="toss">
    <span class="coin">
      {#each strips as i (i)}
        <span class="strip" style:--i={i}></span>
      {/each}
      <span class="face" data-side="heads">
        <span class="field">
          <Icon name="dice.heads" size="lg" />
          <Text msg={{ key: "game.coin.heads" }} role="caption" tone="inherit" uppercase />
        </span>
      </span>
      <span class="face" data-side="tails">
        <span class="field">
          <Icon name="dice.tails" size="lg" />
          <Text msg={{ key: "game.coin.tails" }} role="caption" tone="inherit" uppercase />
        </span>
      </span>
    </span>
  </span>
</span>

<style>
  .coin3d {
    --thick: calc(var(--coin) * 0.075);
    position: relative;
    display: block;
    inline-size: var(--coin);
    block-size: var(--coin);
  }

  /* Light from the upper left: the shadow falls down and right, further and
     softer the higher the coin. */
  .shadow {
    position: absolute;
    inset: 0;
    border-radius: 50%;
    background: color-mix(in srgb, var(--wp-sys-dice-shade) 60%, transparent);
    opacity: calc(1 - var(--lift) * 0.7);
    transform: translate(
        calc(var(--coin) * (0.04 + var(--lift) * 0.3)),
        calc(var(--coin) * (0.06 + var(--lift) * 0.42))
      )
      scale(calc(0.98 + var(--lift) * 0.1));
    filter: blur(calc(3px + var(--lift) * 10px));
  }

  .toss {
    position: absolute;
    inset: 0;
    perspective: calc(var(--coin) * 6);
    filter: blur(calc(var(--blur) * 1px));
    transform: scale(calc(1 + var(--lift) * 0.85));
  }

  .coin {
    position: absolute;
    inset: 0;
    transform-style: preserve-3d;
    transform: rotateY(calc(var(--tilt) * 1deg)) rotateX(calc(var(--flip) * 1deg));
  }

  .strip {
    position: absolute;
    inset-block-start: 50%;
    inset-inline-start: 50%;
    inline-size: calc(var(--coin) * 3.1416 / var(--strips) + 1px);
    block-size: var(--thick);
    margin-block-start: calc(var(--thick) / -2);
    margin-inline-start: calc(var(--coin) * 3.1416 / var(--strips) / -2 - 0.5px);
    background: repeating-linear-gradient(
      90deg,
      var(--wp-sys-dice-coin-edge) 0 1px,
      var(--wp-sys-dice-coin-rim) 1px 3px
    );
    transform: rotateZ(calc(var(--i) * 360deg / var(--strips)))
      translateY(calc(var(--coin) / -2)) rotateX(90deg);
  }

  .face {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    padding: 9%;
    border-radius: 50%;
    background: radial-gradient(
      circle at 35% 30%,
      var(--wp-sys-dice-coin-face) 0 40%,
      var(--wp-sys-dice-coin-rim) 100%
    );
    box-shadow:
      inset 0 0 0 calc(var(--coin) * 0.035) var(--wp-sys-dice-coin-rim),
      inset 0 0 0 calc(var(--coin) * 0.05) color-mix(in srgb, var(--wp-sys-dice-coin-ink) 35%, transparent);
    backface-visibility: hidden;
    overflow: hidden;
  }

  /* The face darkens as it turns from the light, and a highlight sweeps
     across it. */
  .face::before {
    position: absolute;
    inset: 0;
    background: linear-gradient(
      160deg,
      transparent 30%,
      color-mix(in srgb, var(--wp-sys-dice-body) 70%, transparent) 50%,
      transparent 70%
    );
    background-size: 100% 260%;
    background-position: 0 calc(50% + var(--sheen) * 60%);
    opacity: 0.75;
    content: "";
  }

  .face::after {
    position: absolute;
    inset: 0;
    background: var(--wp-sys-dice-shade);
    opacity: calc((1 - var(--light)) * 0.42);
    content: "";
  }

  .face[data-side="heads"] {
    transform: translateZ(calc(var(--thick) / 2));
  }

  .face[data-side="tails"] {
    transform: rotateX(180deg) translateZ(calc(var(--thick) / 2));
  }

  .field {
    opacity: var(--legible);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--wp-space-050);
    color: var(--wp-sys-dice-coin-ink);
    /* Struck metal: a light edge below, a dark edge above. */
    filter: drop-shadow(0 1px 0 color-mix(in srgb, var(--wp-sys-dice-body) 55%, transparent))
      drop-shadow(0 -1px 0 color-mix(in srgb, var(--wp-sys-dice-coin-ink) 35%, transparent));
  }
</style>
