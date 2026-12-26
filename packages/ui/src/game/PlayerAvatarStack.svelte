<!--
  Overlapping avatars for a team (04 §5.4). Up to `max` are drawn and the rest
  collapse into "+N". The stack is one image for assistive technology, named
  by the people in it: "Team Blue: Ana, Ben and 2 more". The names come from
  the list formatter of the locale.
-->
<script lang="ts">
  import { getMessagesContext } from "../context/messages.ts";
  import Avatar from "../display/Avatar.svelte";
  import Text from "../foundations/Text.svelte";
  import type { UserText } from "../msg.ts";
  import type { PlayerView } from "./game.ts";

  interface Props {
    players: readonly PlayerView[];
    max?: number;
    size?: "xs" | "sm" | "md" | "lg";
    /** The team's name, put in front of the names in the spoken label. */
    team?: UserText | undefined;
  }

  const { players, max = 4, size = "md", team }: Props = $props();

  const messages = getMessagesContext();
  const shown = $derived(players.slice(0, max));
  const hidden = $derived(Math.max(0, players.length - shown.length));

  const label = $derived.by(() => {
    if (players.length === 0) return { key: "game.avatarStack.empty" };
    const list = new Intl.ListFormat(messages.locale, { type: "conjunction", style: "long" });
    const names = list.format(shown.map((p) => messages.resolve(p.name)));
    const text = hidden === 0
      ? names
      : messages.resolve({ key: "game.avatarStack.more", params: { names, count: hidden } });
    return team === undefined
      ? { key: "game.avatarStack.label", params: { names: text } }
      : { key: "game.avatarStack.labelTeam", params: { team: messages.resolve(team), names: text } };
  });
</script>

<span class="stack" role="img" aria-label={messages.resolve(label)} data-size={size}>
  {#each shown as player (player.id)}
    <span class="item"><Avatar name={player.name} src={player.src} {size} decorative /></span>
  {/each}
  {#if hidden > 0}
    <span class="item overflow" aria-hidden="true">
      <Text msg={{ key: "game.avatarStack.overflow", params: { count: hidden } }} role="label" tone="inherit" numeric />
    </span>
  {/if}
</span>

<style>
  .stack {
    --overlap: calc(var(--wp-space-200) * -1);
    display: inline-flex;
    align-items: center;
    padding-inline-start: calc(var(--overlap) * -1);
  }

  /* Each item is its own stacking context, so the order in the stack is the
     order of painting: the "+N" chip is last and sits in front of the avatar
     it overlaps, whatever the avatars draw inside themselves. */
  .item {
    position: relative;
    isolation: isolate;
    display: inline-flex;
    margin-inline-start: var(--overlap);
    border-radius: 50%;
    box-shadow: 0 0 0 var(--wp-space-050) var(--wp-sys-surface-base);
  }

  .overflow {
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    min-inline-size: var(--wp-size-avatar-md);
    block-size: var(--wp-size-avatar-md);
    padding-inline: var(--wp-space-100);
    border-radius: var(--wp-radius-pill);
    background: var(--wp-sys-role-neutral-container);
    color: var(--wp-sys-role-neutral-on-container);
  }

  .stack[data-size="xs"] .overflow {
    min-inline-size: var(--wp-size-avatar-xs);
    block-size: var(--wp-size-avatar-xs);
  }

  .stack[data-size="sm"] .overflow {
    min-inline-size: var(--wp-size-avatar-sm);
    block-size: var(--wp-size-avatar-sm);
  }

  .stack[data-size="lg"] .overflow {
    min-inline-size: var(--wp-size-avatar-lg);
    block-size: var(--wp-size-avatar-lg);
  }
</style>
