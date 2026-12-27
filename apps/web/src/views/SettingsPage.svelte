<!--
  The page of a settings screen (view): a padded column that stays a
  comfortable width and fills a phone. Beside the list of settings on a wide
  window (the Profile layout marks it with `data-profile-wide`) the page is
  the pane: it has no frame of its own and says its title, which a pushed
  screen's bar says on a phone.
-->
<script lang="ts">
  import { Heading, type TextContent } from "@jetlag/ui";
  import type { Snippet } from "svelte";

  interface Props {
    /** The test id of the screen. */
    name: string;
    /** The page's title, for when it has no bar. */
    title?: TextContent | undefined;
    children: Snippet;
  }

  const { name, title, children }: Props = $props();
</script>

<div class="frame" data-testid={name}>
  <div class="page">
    {#if title !== undefined}
      <div class="title"><Heading msg={title} level={1} /></div>
    {/if}
    {@render children()}
  </div>
</div>

<style>
  .frame {
    box-sizing: border-box;
    inline-size: 100%;
    min-block-size: 100%;
  }

  .page {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-500);
    box-sizing: border-box;
    inline-size: 100%;
    max-inline-size: 40rem;
    margin-inline: auto;
    padding: var(--wp-space-400);
  }

  .title {
    display: none;
  }

  :global([data-profile-wide]) .page {
    max-inline-size: none;
    margin-inline: 0;
    padding: var(--wp-space-600) 0;
  }

  /* The heading is as tall as the avatar beside it, so the two line up. */
  :global([data-profile-wide]) .title {
    display: flex;
    align-items: center;
    min-block-size: 3.5rem;
  }
</style>
