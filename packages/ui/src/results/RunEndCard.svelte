<!--
  The title card at the end of a run (04 §2.8 "Found / run end"): a navy badge
  with the ending word on a tilted amber band that slams in. FOUND, SNIPED,
  HARD-OUT or DID NOT HIDE. The card has no confetti. With reduced motion it
  just appears. The word is text, so the ending never rests on colour.
-->
<script lang="ts">
  import { getMessagesContext } from "../context/messages.ts";
  import Text from "../foundations/Text.svelte";
  import type { UserText } from "../msg.ts";
  import { ENDING_KEYS, type RunEnding } from "./results.ts";

  interface Props {
    ending: RunEnding;
    /** 1-based. */
    runIndex: number;
    runCount: number;
    team: UserText;
    /** Play the slam. Off, the card is simply there. */
    animate?: boolean;
  }

  const { ending, runIndex, runCount, team, animate = true }: Props = $props();

  const messages = getMessagesContext();
</script>

<div class="card" data-ending={ending} data-animate={animate || undefined}>
  <Text msg={{ key: "game.runSummary.run", params: { index: runIndex, count: runCount } }} role="label" tone="inherit" />
  <span class="band">
    <Text msg={{ key: ENDING_KEYS[ending] }} role="cardTitle" tone="inherit" as="strong" uppercase />
  </span>
  <Text msg={{ key: "game.runSummary.hidingTeam", params: { team: messages.resolve(team) } }} role="callout" tone="inherit" />
</div>

<style>
  .card {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--wp-space-300);
    box-sizing: border-box;
    padding: var(--wp-space-500) var(--wp-space-400);
    /* The logo badge (04 §2.1.2): a navy field in an off-white frame. The
       thin navy edge outside the frame keeps it visible on a light page. */
    border: var(--wp-border-frame-card) solid var(--wp-sys-surface-badge-frame);
    border-radius: var(--wp-shape-badge-outer-radius);
    box-shadow: 0 0 0 2px var(--wp-sys-surface-badge-field);
    background: var(--wp-sys-surface-badge-field);
    color: var(--wp-sys-surface-badge-frame);
    text-align: center;
  }

  .band {
    display: inline-block;
    padding: var(--wp-space-100) var(--wp-space-600);
    background: var(--wp-sys-brand-highlight);
    color: var(--wp-sys-brand-on-highlight);
    border-radius: var(--wp-shape-banner-radius);
    transform: rotate(var(--wp-angle-banner));
  }

  .card[data-animate] .band {
    animation: slam var(--wp-motion-banner-slam-duration) var(--wp-motion-banner-slam-easing) both;
  }

  /* From the slam scale to rest, with one frame of overshoot on the way. */
  @keyframes slam {
    0% {
      transform: rotate(0deg) scale(var(--wp-motion-banner-slam-scale-from));
      opacity: 0;
    }
    70% {
      transform: rotate(var(--wp-angle-banner)) scale(0.96);
      opacity: 1;
    }
    100% {
      transform: rotate(var(--wp-angle-banner)) scale(1);
      opacity: 1;
    }
  }

  /* Reduced motion: no slam (04 §4.4). */
  :global([data-motion="reduced"]) .card[data-animate] .band {
    animation: none;
  }

  @media (prefers-reduced-motion: reduce) {
    :global([data-motion="system"]) .card[data-animate] .band {
      animation: none;
    }
  }
</style>
