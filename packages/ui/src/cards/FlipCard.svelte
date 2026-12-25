<!--
  A card that is dealt and turned over (04 §5.9.6). It holds two sides: the
  back, shown while `faceUp` is off, and the front. A card that arrives
  face-up slides in from above, as if from the deck, and then turns from back
  to face with a 3D rotation. Only `transform` and `opacity` change, so the
  movement stays on the compositor. Cards of one deal take `index` as their
  place in the line and start one after another.

  With reduced motion nothing moves: the two sides cross-fade instead. The
  side that is not showing is `inert` and hidden from assistive technology, so
  one card is one thing to a screen reader and a tap can only reach the face.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { getOptionalThemeContext } from "../context/theme.ts";
  import { reducedMotion } from "../internal/motion.ts";

  interface Props {
    /** Whether the face shows. Off, it is the back. */
    faceUp: boolean;
    /** The place in a deal, from 0. Delays the start. */
    index?: number;
    /** Slide in from the deck when it first appears. */
    deal?: boolean;
    back: Snippet;
    front: Snippet;
  }

  const { faceUp, index = 0, deal = true, back, front }: Props = $props();

  const theme = getOptionalThemeContext();
  const calm = $derived(reducedMotion(theme?.motion ?? "system"));

  let root = $state<HTMLElement>();
  // Off until the first frame is laid out, so the deal and the turn play.
  let arrived = $state(false);
  // A card that comes face-up waits for its own deal before it turns.
  // svelte-ignore state_referenced_locally
  const turnsOnDeal = faceUp && deal;

  $effect(() => {
    if (root === undefined || arrived) return;
    root.getBoundingClientRect();
    arrived = true;
  });

  const up = $derived(faceUp && arrived);
</script>

<div
  class="flip"
  bind:this={root}
  data-up={up ? "" : undefined}
  data-arrived={arrived || !deal ? "" : undefined}
  data-after-deal={turnsOnDeal ? "" : undefined}
  data-calm={calm ? "" : undefined}
  style:--flip-index={index}
>
  <!-- The card is lifted off the table while it turns. -->
  <div class="lift">
    <div class="turn">
      <div class="side back" inert={up} aria-hidden={up ? "true" : undefined}>
        {@render back()}
      </div>
      <div class="side front" inert={!up} aria-hidden={up ? undefined : "true"}>
        {@render front()}
      </div>
    </div>
  </div>
</div>

<style>
  .flip {
    --flip-step: var(--wp-motion-duration-fast);
    --flip-lead: calc(var(--flip-index) * var(--flip-step));
    display: grid;
    /* Close enough that the turn reads as a card in the hand, not a flat
       squeeze. */
    perspective: 55rem;
    transition:
      transform var(--wp-motion-duration-slow) var(--wp-motion-easing-emphasized),
      opacity var(--wp-motion-duration-slow) var(--wp-motion-easing-standard);
    transition-delay: calc(var(--flip-index) * var(--flip-step));
  }

  /* Not yet dealt: above and a little smaller, and not seen. */
  .flip:not([data-arrived]) {
    transform: translateY(-2.5rem) scale(0.92);
    opacity: 0;
  }

  .lift {
    display: grid;
    transform-style: preserve-3d;
  }

  /* Up off the table and back down, over the length of the turn: a card is
     picked up to be turned, so it is never only an edge in place. */
  .flip[data-up] .lift {
    animation: lift var(--wp-motion-duration-deliberate) var(--wp-motion-easing-standard) var(--flip-lead) both;
  }

  @keyframes lift {
    0% {
      transform: translateY(0) scale(1);
    }

    45% {
      transform: translateY(calc(var(--wp-space-200) * -1)) scale(1.04);
    }

    100% {
      transform: translateY(0) scale(1);
    }
  }

  .turn {
    display: grid;
    transform-style: preserve-3d;
    transition: transform var(--wp-motion-duration-deliberate) var(--wp-motion-easing-emphasized);
    transition-delay: var(--flip-lead);
  }

  /* A card that came face-up turns once it has landed. */
  .flip[data-after-deal] {
    --flip-lead: calc(var(--flip-index) * var(--flip-step) + var(--wp-motion-duration-slow));
  }

  .flip[data-up] .turn {
    transform: rotateY(180deg);
  }

  .side {
    grid-area: 1 / 1;
    display: grid;
    min-inline-size: 0;
    -webkit-backface-visibility: hidden;
    backface-visibility: hidden;
  }

  .side :global(.card) {
    block-size: 100%;
  }

  .front {
    transform: rotateY(180deg);
  }

  /*
    The side that faces away is also hidden by opacity, switched at the half
    turn, so a renderer that draws a 3D turn flat (some WebKit builds ignore
    backface-visibility) still never shows a mirrored face.
  */
  .back,
  .front {
    transition: opacity 0s linear calc(var(--flip-lead) + var(--wp-motion-duration-deliberate) / 2);
  }

  .front {
    opacity: 0;
  }

  .flip[data-up] .back {
    opacity: 0;
  }

  .flip[data-up] .front {
    opacity: 1;
  }

  /* Reduced motion: no movement, a cross-fade. A fade is not movement, so it keeps a short time of its own. */
  .flip[data-calm] {
    perspective: none;
    transform: none;
    transition: none;
  }

  .flip[data-calm]:not([data-arrived]) {
    transform: none;
    opacity: 1;
  }

  .flip[data-calm] .lift,
  .flip[data-calm][data-up] .lift {
    animation: none;
  }

  .flip[data-calm] .turn,
  .flip[data-calm][data-up] .turn {
    transform: none;
    transform-style: flat;
    transition: none;
  }

  .flip[data-calm] .front {
    transform: none;
    opacity: 0;
    transition: opacity 160ms linear;
  }

  .flip[data-calm] .back {
    opacity: 1;
    transition: opacity 160ms linear;
  }

  .flip[data-calm][data-up] .front {
    opacity: 1;
  }

  .flip[data-calm][data-up] .back {
    opacity: 0;
  }
</style>
