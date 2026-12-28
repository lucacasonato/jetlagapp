<!--
  The reactions under a message (04 §5.6): a compact pill for each emoji with
  its count, as WhatsApp and Signal draw them. The viewer's own reaction sits
  on a soft tint, with no check mark. With `onToggle` a pill is a toggle
  button (its hit area is 48 px, larger than the pill); without it (a
  spectator, a read-only channel) the pills are plain. A pill shows the emoji
  and the count; its name also says how many reacted and whether the viewer is
  one of them, and the pressed state says whether pressing it takes the
  viewer's reaction back.
-->
<script lang="ts">
  import { getMessagesContext } from "../context/messages.ts";
  import Pressable from "../foundations/Pressable.svelte";
  import Text from "../foundations/Text.svelte";
  import type { Reaction } from "./feed.ts";

  interface Props {
    reactions: readonly Reaction[];
    onToggle?: ((emoji: string) => void) | undefined;
  }

  const { reactions, onToggle }: Props = $props();

  const messages = getMessagesContext();

  const nameOf = (reaction: Reaction) => ({
    key: reaction.own ? "feed.reaction.chipLabelOwn" : "feed.reaction.chipLabel",
    params: { emoji: reaction.emoji, count: reaction.count },
  });
</script>

{#snippet face(reaction: Reaction)}
  <span class="face">
    <Text msg={{ key: "feed.reaction.chip", params: { emoji: reaction.emoji, count: reaction.count } }} role="label" tone="inherit" numeric />
  </span>
{/snippet}

{#if reactions.length > 0}
  <div
    class="bar"
    role="group"
    aria-label={messages.resolve({ key: "feed.reaction.group" })}
  >
    {#each reactions as reaction (reaction.emoji)}
      <span class="pill" data-own={reaction.own || undefined}>
        {#if onToggle === undefined}
          <span role="img" aria-label={messages.resolve(nameOf(reaction))}>{@render face(reaction)}</span>
        {:else}
          <Pressable
            label={nameOf(reaction)}
            pressed={reaction.own}
            hitSlop="outset"
            radius="pill"
            onPress={() => onToggle(reaction.emoji)}
          >
            {@render face(reaction)}
          </Pressable>
        {/if}
      </span>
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

  /* About 28 pt tall, fully rounded, on a quiet fill; the viewer's own on a
     soft tint of the accent. */
  .pill {
    display: inline-flex;
    border-radius: var(--wp-radius-pill);
    background: var(--wp-sys-surface-raised);
    color: var(--wp-sys-text-primary);
    box-shadow: 0 0 0 1px var(--wp-sys-border-subtle);
  }

  .pill[data-own] {
    background: color-mix(in srgb, var(--wp-accent) 18%, var(--wp-sys-surface-raised));
    box-shadow: 0 0 0 1px color-mix(in srgb, var(--wp-accent) 30%, transparent);
  }

  :global([data-theme="sunlight"]) .pill {
    box-shadow: 0 0 0 var(--wp-border-frame-chip) var(--wp-sys-border-strong);
  }

  .face {
    display: inline-flex;
    align-items: center;
    box-sizing: border-box;
    min-block-size: 1.75rem;
    padding-inline: var(--wp-space-200);
    white-space: nowrap;
  }
</style>
