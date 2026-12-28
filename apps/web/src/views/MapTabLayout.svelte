<!--
  The Map tab's frame (03 §2.9.1, §2.9.2): the map fills the tab and the
  status panel sits under it on a phone, and in a column next to it when
  there is room. The panel never covers the map, so the map's own buttons and
  credits stay in reach. `actions` are pinned to the bottom of the panel,
  above the tab bar where the thumb is; the rest of the panel scrolls. A
  view: it renders what it is given (V2-17).
-->
<script lang="ts">
  import type { Snippet } from "svelte";

  interface Props {
    map: Snippet;
    children: Snippet;
    actions?: Snippet | undefined;
  }

  const { map, children, actions }: Props = $props();
</script>

<div class="frame" data-testid="map-tab">
  <div class="tab">
    <div class="map">{@render map()}</div>
    <section class="panel">
      <div class="content">
        {@render children()}
      </div>
      {#if actions !== undefined}
        <div class="actions">{@render actions()}</div>
      {/if}
    </section>
  </div>
</div>

<style>
  .frame {
    container-type: size;
    block-size: 100%;
    min-block-size: 30rem;
  }

  .tab {
    display: flex;
    flex-direction: column;
    block-size: 100%;
  }

  .map {
    position: relative;
    flex: 1 1 auto;
    min-block-size: 14rem;
  }

  .panel {
    display: flex;
    flex: 0 1 auto;
    flex-direction: column;
    max-block-size: 55cqb;
    min-block-size: 0;
    background: var(--wp-sys-surface-base);
    position: relative;
    z-index: 3;
    border-block-start: var(--wp-border-frame-chip) solid
      var(--wp-sys-border-subtle);
  }

  .content {
    flex: 0 1 auto;
    min-block-size: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: var(--wp-space-400);
  }

  .actions {
    flex: none;
    padding: var(--wp-space-300) var(--wp-space-400) var(--wp-space-400);
    border-block-start: var(--wp-border-frame-chip) solid
      var(--wp-sys-border-subtle);
  }

  @container (min-width: 52rem) {
    .tab {
      flex-direction: row;
    }

    .map {
      flex: 1 1 60%;
    }

    .panel {
      flex: 0 0 min(26rem, 40%);
      max-block-size: none;
      border-block-start: none;
      border-inline-start: var(--wp-border-frame-chip) solid
        var(--wp-sys-border-subtle);
    }

    .content {
      flex: 1 1 auto;
    }
  }
</style>
