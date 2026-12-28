<!--
  The reactions under a message (04 §5.6): one chip for each emoji with its
  count, highlighted when the viewer reacted. With `onToggle` a chip is a
  toggle button; without it (a spectator, a read-only channel) the chips are
  plain. A chip shows the emoji and the count; its name also says how many
  reacted and whether the viewer is one of them, and the pressed state says
  whether pressing it takes the viewer's reaction back.
-->
<script lang="ts">
  import Chip from "../display/Chip.svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import type { Reaction } from "./feed.ts";

  interface Props {
    reactions: readonly Reaction[];
    onToggle?: ((emoji: string) => void) | undefined;
  }

  const { reactions, onToggle }: Props = $props();

  const messages = getMessagesContext();
</script>

{#if reactions.length > 0}
  <div
    class="bar"
    role="group"
    aria-label={messages.resolve({ key: "feed.reaction.group" })}
  >
    {#each reactions as reaction (reaction.emoji)}
      <Chip
        label={{ key: "feed.reaction.chip", params: { emoji: reaction.emoji, count: reaction.count } }}
        accessibleLabel={{
          key: reaction.own ? "feed.reaction.chipLabelOwn" : "feed.reaction.chipLabel",
          params: { emoji: reaction.emoji, count: reaction.count },
        }}
        selected={reaction.own}
        onPress={onToggle === undefined ? undefined : () => onToggle(reaction.emoji)}
      />
    {/each}
  </div>
{/if}

<style>
  .bar {
    display: flex;
    flex-wrap: wrap;
    gap: var(--wp-space-100);
    align-items: center;
  }
</style>
