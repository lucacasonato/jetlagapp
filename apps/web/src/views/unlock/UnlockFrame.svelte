<!--
  The page of an unlock screen (view). On a phone the content is one column
  and the actions (`foot`) stay at the bottom of the screen over it. On a wide
  screen the content sits in a card next to an optional `aside`, and the
  actions follow the content inside the card: no bar across the page.
-->
<script lang="ts">
  import { Card } from "@jetlag/ui";
  import type { Snippet } from "svelte";

  interface Props {
    wide: boolean;
    /** Wide only: what the person may want to know, beside the card. */
    aside?: Snippet | undefined;
    /** Under the content on a wide screen, pinned to the bottom on a phone. */
    foot?: Snippet | undefined;
    /** The content keeps its own foot: no space under it on a phone. */
    flush?: boolean;
    children: Snippet;
  }

  const { wide, aside, foot, flush = false, children }: Props = $props();
</script>

{#if wide}
  <div class="wide" data-testid="unlock" data-layout="wide">
    {#if aside !== undefined}
      <aside class="aside">{@render aside()}</aside>
    {/if}
    <div class="panel" data-alone={aside === undefined || undefined}>
      <Card variant="elevated">
        <div class="card">
          {@render children()}
          {#if foot !== undefined}
            <div class="inline">{@render foot()}</div>
          {/if}
        </div>
      </Card>
    </div>
  </div>
{:else}
  <div class="narrow" data-testid="unlock" data-layout="narrow">
    <div class="body" data-flush={flush || undefined}>{@render children()}</div>
    {#if foot !== undefined}
      <div class="foot">{@render foot()}</div>
    {/if}
  </div>
{/if}

<style>
  .narrow {
    --wp-unlock-gutter: var(--wp-space-400);
    display: flex;
    flex-direction: column;
    flex: 1;
    box-sizing: border-box;
    inline-size: 100%;
    max-inline-size: 36rem;
    margin-inline: auto;
  }

  .body {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: var(--wp-space-300);
    padding: var(--wp-space-200) var(--wp-space-400) var(--wp-space-400);
  }

  .body[data-flush] {
    padding-block-end: 0;
  }

  .foot {
    position: sticky;
    inset-block-end: 0;
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
    padding: var(--wp-space-200) var(--wp-space-400);
    background: var(--wp-sys-surface-base);
    border-block-start: 1px solid var(--wp-sys-border-subtle);
  }

  .wide {
    display: grid;
    grid-template-columns: minmax(0, 22rem) minmax(0, 30rem);
    gap: var(--wp-space-1000);
    align-items: start;
    justify-content: center;
    box-sizing: border-box;
    padding: var(--wp-space-800) var(--wp-space-600);
  }

  .panel[data-alone] {
    grid-column: 1 / -1;
    justify-self: center;
    inline-size: 100%;
    max-inline-size: 30rem;
  }

  .aside {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-600);
    padding-block-start: var(--wp-space-400);
  }

  .card {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-300);
    padding: var(--wp-space-600);
  }

  .inline {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
    margin-block-start: var(--wp-space-200);
  }
</style>
