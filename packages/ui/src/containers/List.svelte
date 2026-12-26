<!--
  A list of rows (04 §5.3). Put `ListItem`s in it, or `ListSection`s that hold
  items under a header. Rows are always one rounded block (the same corners
  for plain and sectioned lists, in every look), so a page can mix both.
  `inset` sets the list in from the screen edges.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { getThemeContext } from "../context/theme.ts";
  import type { TextContent } from "../msg.ts";
  import { getMessagesContext } from "../context/messages.ts";

  interface Props {
    inset?: boolean;
    /** Names the list for assistive technology. */
    label?: TextContent | undefined;
    children: Snippet;
  }

  const { inset = false, label, children }: Props = $props();

  const theme = getThemeContext();
  const messages = getMessagesContext();
</script>

<ul
  class="list"
  data-inset={inset || undefined}
  data-look={theme.look}
  aria-label={label === undefined ? undefined : messages.resolve(label)}
>
  {@render children()}
</ul>

<style>
  .list {
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .list[data-inset] {
    padding-inline: var(--wp-space-400);
  }

  /* Rows placed directly in the list form the same block as a section's. */
  .list:has(> :global(.item)) {
    overflow: hidden;
    border-radius: var(--wp-radius-lg);
    background: var(--wp-sys-surface-raised);
  }

  .list[data-inset]:has(> :global(.item)) {
    margin-inline: var(--wp-space-400);
    padding-inline: 0;
  }
</style>
