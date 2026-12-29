<!--
  The Game tab's frame (03 §2.7): the tab scrolls, and the run's actions
  (`actions`: start the end game, found) are pinned to the bottom of the
  viewport, above the tab bar where the thumb is, on every look. A view: it
  renders what it is given (V2-17).
-->
<script lang="ts">
  import type { Snippet } from "svelte";

  interface Props {
    children: Snippet;
    actions?: Snippet | undefined;
  }

  const { children, actions }: Props = $props();
</script>

<div class="frame" data-testid="game-tab">
  <div class="content">{@render children()}</div>
  {#if actions !== undefined}
    <div class="actions" data-testid="game-actions">
      <div class="inner">{@render actions()}</div>
    </div>
  {/if}
</div>

<style>
  /* The screen scrolls (its large title collapses with it); the actions
     stick to the bottom of what shows. */
  .frame {
    display: flex;
    flex-direction: column;
    min-block-size: 100%;
  }

  .content {
    flex: 1 0 auto;
  }

  .actions {
    position: sticky;
    inset-block-end: 0;
    z-index: 2;
    flex: none;
    padding: var(--wp-space-300) var(--wp-space-400) var(--wp-space-400);
    border-block-start: var(--wp-border-frame-chip) solid
      var(--wp-sys-border-subtle);
    background: var(--wp-sys-surface-base);
  }

  .inner {
    max-inline-size: 40rem;
    margin-inline: auto;
  }
</style>
