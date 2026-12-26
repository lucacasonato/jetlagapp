<!--
  The start of a game (03 §2.6, L7): 3, 2, 1, then the order the teams hide
  in and what that means for this player. It covers the whole app. A view.
-->
<script lang="ts">
  import { FullScreenTakeover, HidingOrderList, Text } from "@jetlag/ui";
  import type { SequenceView } from "./lobby.ts";

  interface Props {
    sequence: SequenceView;
    onContinue: () => void;
  }

  const { sequence, onContinue }: Props = $props();

  const counting = $derived(sequence.phase === "countdown");
</script>

<div data-testid="start-sequence" data-phase={sequence.phase}>
  <FullScreenTakeover
    open
    kind="start"
    title={counting ? { key: "lobby.sequence.title" } : sequence.headline}
    body={counting ? undefined : sequence.body}
    actions={counting
    ? []
    : [{ label: { key: "lobby.sequence.continue" }, onPress: onContinue }]}
  >
    {#if counting}
      <!-- Each number comes in on its own, so the countdown has a beat. -->
      {#key sequence.count}
        <div class="count" data-testid="countdown">
          <Text
            msg={{ key: "lobby.sequence.count", params: { count: sequence.count } }}
            role="timerXl"
            numeric
            tone="inherit"
            as="p"
          />
        </div>
      {/key}
    {:else}
      <div class="order">
        <HidingOrderList runs={sequence.runs} />
      </div>
    {/if}
  </FullScreenTakeover>
</div>

<style>
  .count {
    min-block-size: 10rem;
    display: flex;
    align-items: center;
    justify-content: center;
    animation: beat var(--wp-motion-duration-deliberate) var(--wp-motion-easing-emphasized) both;
  }

  @keyframes beat {
    from {
      opacity: 0;
      transform: scale(0.6);
    }

    to {
      opacity: 1;
      transform: scale(1);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .count {
      animation: none;
    }
  }

  .order {
    inline-size: 100%;
    text-align: start;
  }
</style>
