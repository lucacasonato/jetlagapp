<!--
  The mark of a team slot: six shapes, each in the slot's team colour. Internal
  to the team components. Decoration: the name is always written next to it.
-->
<script lang="ts">
  import type { TeamSlot } from "./game.ts";

  interface Props {
    slot: TeamSlot;
  }

  const { slot }: Props = $props();
</script>

<svg class="mark" data-slot={slot} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
  {#if slot === "team.1"}
    <circle cx="12" cy="12" r="8" />
  {:else if slot === "team.2"}
    <rect x="4.5" y="4.5" width="15" height="15" rx="2" />
  {:else if slot === "team.3"}
    <path d="M12 3.5 21 19.5H3z" />
  {:else if slot === "team.4"}
    <path d="M12 2.5 21.5 12 12 21.5 2.5 12z" />
  {:else if slot === "team.5"}
    <path d="M7.5 4.2h9L21 12l-4.5 7.8h-9L3 12z" />
  {:else}
    <path d="M12 2.5l2.9 6.6 7.1.6-5.4 4.7 1.6 7-6.2-3.7-6.2 3.7 1.6-7L2 9.7l7.1-.6z" />
  {/if}
</svg>

<style>
  .mark {
    inline-size: var(--wp-size-icon-md);
    block-size: var(--wp-size-icon-md);
    color: var(--wp-sys-team-1-solid);
    fill: currentColor;
    stroke: currentColor;
    stroke-width: 1;
    stroke-linejoin: round;
  }

  .mark[data-slot="team.2"] {
    color: var(--wp-sys-team-2-solid);
  }

  .mark[data-slot="team.3"] {
    color: var(--wp-sys-team-3-solid);
  }

  .mark[data-slot="team.4"] {
    color: var(--wp-sys-team-4-solid);
  }

  .mark[data-slot="team.5"] {
    color: var(--wp-sys-team-5-solid);
  }

  .mark[data-slot="team.6"] {
    color: var(--wp-sys-team-6-solid);
  }
</style>
