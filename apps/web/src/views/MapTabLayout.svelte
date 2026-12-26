<!--
  The Map tab's frame (03 §2.9.1, §2.9.2): the map above and the status panel
  below it on a phone, side by side when there is room. The panel is given as
  a snippet. A view: it renders what it is given (V2-17).
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import MapSlot from "./MapSlot.svelte";

  interface Props {
    children: Snippet;
  }

  const { children }: Props = $props();
</script>

<div class="frame" data-testid="map-tab">
  <div class="tab">
    <div class="map"><MapSlot /></div>
    <section class="panel">
      {@render children()}
    </section>
  </div>
</div>

<style>
  .frame {
    container-type: inline-size;
    min-block-size: 100%;
  }

  .tab {
    display: flex;
    flex-direction: column;
    min-block-size: 100%;
  }

  .map {
    display: flex;
    flex: none;
    block-size: 9rem;
  }

  .panel {
    flex: none;
    background: var(--wp-sys-surface-base);
    border-block-start: var(--wp-border-frame-chip) solid
      var(--wp-sys-border-subtle);
    padding: var(--wp-space-400);
  }

  @container (min-width: 52rem) {
    .tab {
      flex-direction: row;
    }

    .map {
      flex: 1 1 60%;
      block-size: auto;
    }

    .panel {
      flex: 0 0 min(28rem, 40%);
      border-block-start: none;
      border-inline-start: var(--wp-border-frame-chip) solid
        var(--wp-sys-border-subtle);
      overflow-y: auto;
    }
  }
</style>
