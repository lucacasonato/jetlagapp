<!--
  The value for the current game size, or all three with the current one
  emphasised (04 §5.4): card values like "[S10, M20, L30] min". The caller
  formats a value (a duration, a distance) into text with `format`. Alone it
  reads only the current value. With `showAll` it reads all three in one
  sentence ("10 minutes in small games, 20 minutes in medium games, ...").
  `current` defaults to the size of the game context.
-->
<script lang="ts" generics="T">
  import { getGameContext } from "../context/game.ts";
  import { getMessagesContext } from "../context/messages.ts";
  import Text from "../foundations/Text.svelte";
  import type { TextContent } from "../msg.ts";
  import SizePill from "./SizePill.svelte";
  import { SIZE_NAMES, type SizeName, sizeName } from "./game.ts";

  interface Props {
    values: Readonly<Record<SizeName, T>>;
    format: (value: T) => TextContent;
    current?: SizeName | undefined;
    showAll?: boolean;
  }

  const { values, format, current, showAll = false }: Props = $props();

  const messages = getMessagesContext();
  const game = getGameContext();
  const now = $derived<SizeName>(current ?? (game === undefined ? "medium" : sizeName(game.size)));
  const text = (size: SizeName): string => messages.resolve(format(values[size]));
  const sentence = $derived({
    key: "game.sizeValue.all",
    params: { small: text("small"), medium: text("medium"), large: text("large") },
  });
</script>

{#if showAll}
  <span class="all" role="group" aria-label={messages.resolve(sentence)}>
    {#each SIZE_NAMES as size (size)}
      <span class="cell" data-current={size === now || undefined} aria-hidden="true">
        <SizePill {size} display="letter" tone={size === now ? "solid" : "outline"} />
        <Text msg={format(values[size])} role={size === now ? "bodyStrong" : "body"} tone={size === now ? "primary" : "secondary"} numeric />
      </span>
    {/each}
  </span>
{:else}
  <Text msg={format(values[now])} role="bodyStrong" numeric />
{/if}

<style>
  .all {
    display: inline-flex;
    flex-wrap: wrap;
    gap: var(--wp-space-200) var(--wp-space-300);
  }

  .cell {
    display: inline-flex;
    align-items: center;
    gap: var(--wp-space-100);
  }

  .cell[data-current] {
    padding-inline-end: var(--wp-space-200);
    border-radius: var(--wp-radius-pill);
    background: var(--wp-accent-container);
  }
</style>
