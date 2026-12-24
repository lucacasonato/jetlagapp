<!--
  What a seeker may know of the hider's hand: how many cards it holds, and the
  limit when the room shows it (04 §5.9.7, 01 §9). Counts only.
-->
<script lang="ts">
  import { getMessagesContext } from "../context/messages.ts";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import type { HandLimit } from "./cards.ts";

  interface Props {
    count: number;
    limit?: HandLimit | undefined;
  }

  const { count, limit }: Props = $props();

  const messages = getMessagesContext();
  const text = $derived(
    limit === undefined
      ? { key: "game.hand.seeker.count", params: { count } }
      : limit === "unlimited"
      ? { key: "game.hand.seeker.countUnlimited", params: { count } }
      : { key: "game.hand.seeker.countLimit", params: { count, limit } },
  );
</script>

<span class="count" role="group" aria-label={messages.resolve(text)}>
  <span class="inner" aria-hidden="true">
    <Icon name="card.deck" size="md" />
    <Text msg={text} role="bodyStrong" numeric />
  </span>
</span>

<style>
  .count {
    display: inline-flex;
    padding: var(--wp-space-200) var(--wp-space-300);
    border: var(--wp-border-frame-chip) solid var(--wp-sys-border-default);
    border-radius: var(--wp-radius-pill);
    background: var(--wp-sys-surface-raised);
  }

  .inner {
    display: inline-flex;
    align-items: center;
    gap: var(--wp-space-200);
  }
</style>
