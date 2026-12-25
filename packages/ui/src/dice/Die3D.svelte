<!--
  A six-sided die in 3D, drawn at a pose from `DieMotion`: rounded ivory
  faces with drilled pips, lit from the upper left, with a shadow on the table
  that shrinks and fades as the die rises. Fast spin blurs it a little. It is
  only a picture: the owner names it for assistive technology.
-->
<script lang="ts">
  import { FACE_PIPS } from "./dice.ts";
  import { DIE_VIEW, faceLight, type Orientation } from "./motion.ts";

  interface Props {
    orientation: Orientation;
    /** Height above the table, in die sizes. */
    lift?: number;
    /** Angular speed in degrees per second. */
    spin?: number;
  }

  const { orientation, lift = 0, spin = 0 }: Props = $props();
  const faces = [1, 2, 3, 4, 5, 6];
  const light = $derived(faceLight(orientation));
  const blur = $derived(Math.min(1.6, Math.max(0, (spin - 400) / 700)));
</script>

<span
  class="die3d"
  aria-hidden="true"
  style:--lift={lift}
  style:--blur={blur}
  style:--rx={orientation.x}
  style:--ry={orientation.y}
  style:--rz={orientation.z}
  style:--vx={DIE_VIEW.x}
  style:--vy={DIE_VIEW.y}
>
  <span class="shadow"></span>
  <span class="lift">
    <span class="view">
      <span class="cube">
        {#each faces as face (face)}
          <span class="core" data-face={face} style:--light={light[face] ?? 1}></span>
        {/each}
        {#each faces as face (face)}
          <span class="face" data-face={face} style:--light={light[face] ?? 1}>
            {#each FACE_PIPS[face] ?? [] as place (place)}
              <span class="pip" data-place={place}></span>
            {/each}
          </span>
        {/each}
      </span>
    </span>
  </span>
</span>

<style>
  .die3d {
    --half: calc(var(--die) / 2);
    position: relative;
    display: block;
    inline-size: var(--die);
    block-size: var(--die);
  }

  .shadow {
    position: absolute;
    inset-inline-start: 50%;
    inset-block-end: calc(var(--die) * -0.16);
    inline-size: calc(var(--die) * 1.3);
    block-size: calc(var(--die) * 0.4);
    border-radius: 50%;
    background: radial-gradient(
      closest-side,
      color-mix(in srgb, var(--wp-sys-dice-shade) 80%, transparent),
      transparent
    );
    opacity: calc(1 - var(--lift) * 1.1);
    transform: translateX(-50%) scale(calc(1 - var(--lift) * 0.45));
    filter: blur(calc(1px + var(--lift) * 6px));
  }

  .lift {
    position: absolute;
    inset: 0;
    perspective: calc(var(--die) * 7);
    filter: blur(calc(var(--blur) * 1px));
    transform: translateY(calc(var(--lift) * var(--die) * -1));
  }

  .view,
  .cube {
    position: absolute;
    inset: 0;
    transform-style: preserve-3d;
  }

  .view {
    transform: rotateX(calc(var(--vx) * 1deg)) rotateY(calc(var(--vy) * 1deg));
  }

  .cube {
    transform: rotateX(calc(var(--rx) * 1deg)) rotateY(calc(var(--ry) * 1deg))
      rotateZ(calc(var(--rz) * 1deg));
  }

  /* A closed inner cube 1 px inside the faces. The faces' rounded corners
     leave a hole where three faces meet; this fills it with the edge colour,
     so the die stays solid from every angle. Its back faces stay hidden:
     drawn, they can sort in front of the faces. */
  .core {
    position: absolute;
    inset: 1px;
    background: var(--wp-sys-dice-edge);
    backface-visibility: hidden;
  }

  .core::after {
    position: absolute;
    inset: 0;
    background: var(--wp-sys-dice-shade);
    opacity: calc((1 - var(--light)) * 0.6);
    content: "";
  }

  .core[data-face="1"] {
    transform: translateZ(calc(var(--half) - 1px));
  }

  .core[data-face="6"] {
    transform: rotateY(180deg) translateZ(calc(var(--half) - 1px));
  }

  .core[data-face="3"] {
    transform: rotateY(90deg) translateZ(calc(var(--half) - 1px));
  }

  .core[data-face="4"] {
    transform: rotateY(-90deg) translateZ(calc(var(--half) - 1px));
  }

  .core[data-face="2"] {
    transform: rotateX(90deg) translateZ(calc(var(--half) - 1px));
  }

  .core[data-face="5"] {
    transform: rotateX(-90deg) translateZ(calc(var(--half) - 1px));
  }

  .face {
    position: absolute;
    inset: 0;
    display: grid;
    grid-template: repeat(3, 1fr) / repeat(3, 1fr);
    box-sizing: border-box;
    padding: 13%;
    overflow: hidden;
    border-radius: 14%;
    background: radial-gradient(
      circle at 38% 32%,
      var(--wp-sys-dice-body) 0 52%,
      var(--wp-sys-dice-edge) 100%
    );
    backface-visibility: hidden;
  }

  /* Faces turned away from the light darken. */
  .face::after {
    position: absolute;
    inset: 0;
    background: var(--wp-sys-dice-shade);
    opacity: calc((1 - var(--light)) * 0.6);
    content: "";
  }

  .face[data-face="1"] {
    transform: translateZ(var(--half));
  }

  .face[data-face="6"] {
    transform: rotateY(180deg) translateZ(var(--half));
  }

  .face[data-face="3"] {
    transform: rotateY(90deg) translateZ(var(--half));
  }

  .face[data-face="4"] {
    transform: rotateY(-90deg) translateZ(var(--half));
  }

  .face[data-face="2"] {
    transform: rotateX(90deg) translateZ(var(--half));
  }

  .face[data-face="5"] {
    transform: rotateX(-90deg) translateZ(var(--half));
  }

  .pip {
    place-self: center;
    inline-size: calc(var(--die) * 0.17);
    block-size: calc(var(--die) * 0.17);
    border-radius: 50%;
    background: radial-gradient(
      circle at 50% 62%,
      color-mix(in srgb, var(--wp-sys-dice-pip) 78%, var(--wp-sys-dice-body)) 0 30%,
      var(--wp-sys-dice-pip) 72%
    );
    box-shadow: inset 0 calc(var(--die) * 0.018) calc(var(--die) * 0.02)
      color-mix(in srgb, var(--wp-sys-dice-shade) 70%, transparent);
  }

  /* The one is drilled bigger, as on a real die. */
  .face[data-face="1"] .pip {
    inline-size: calc(var(--die) * 0.24);
    block-size: calc(var(--die) * 0.24);
  }

  .pip[data-place="tl"] {
    grid-area: 1 / 1;
  }

  .pip[data-place="tc"] {
    grid-area: 1 / 2;
  }

  .pip[data-place="tr"] {
    grid-area: 1 / 3;
  }

  .pip[data-place="ml"] {
    grid-area: 2 / 1;
  }

  .pip[data-place="mc"] {
    grid-area: 2 / 2;
  }

  .pip[data-place="mr"] {
    grid-area: 2 / 3;
  }

  .pip[data-place="bl"] {
    grid-area: 3 / 1;
  }

  .pip[data-place="bc"] {
    grid-area: 3 / 2;
  }

  .pip[data-place="br"] {
    grid-area: 3 / 3;
  }
</style>
