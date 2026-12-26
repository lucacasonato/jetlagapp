<!--
  The page of a settings screen (view): a padded column that stays a
  comfortable width on a desktop and fills a phone. With `wide` the column
  grows to two panes side by side from a wide window, so a page of two groups
  is not one thin strip in the middle of a big window.
-->
<script lang="ts">
  import type { Snippet } from "svelte";

  interface Props {
    /** The test id of the screen. */
    name: string;
    /** From a wide window the children sit side by side. */
    wide?: boolean;
    children: Snippet;
  }

  const { name, wide = false, children }: Props = $props();
</script>

<div class="frame" data-testid={name}>
  <div class="page" data-wide={wide || undefined}>
    {@render children()}
  </div>
</div>

<style>
  .frame {
    container-type: inline-size;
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

  @container (min-width: 56rem) {
    .page {
      padding: var(--wp-space-600);
    }

    .page[data-wide] {
      display: grid;
      grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
      align-items: start;
      gap: var(--wp-space-600);
      max-inline-size: 64rem;
    }
  }
</style>
