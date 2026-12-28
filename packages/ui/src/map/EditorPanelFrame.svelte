<!--
  Story harness: a map editor panel as the side panel shows it, without the
  map, and the last thing it reported (`data-last`). It waits for the
  fixture map, whose stations and lines the panels list. Not part of the
  design system.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import type { StoryMap as Map } from "../storydata-map.ts";
  import StoryMap from "./StoryMap.svelte";

  interface Props {
    content: Snippet<[Map, (what: string) => void]>;
  }

  const { content }: Props = $props();
  let last = $state("");
  const note = (what: string) => {
    last = what;
  };
</script>

<StoryMap>
  {#snippet children(map)}
    <div class="frame" data-last={last}>
      {@render content(map, note)}
    </div>
  {/snippet}
</StoryMap>

<style>
  .frame {
    box-sizing: border-box;
    inline-size: 100%;
    max-inline-size: 26rem;
    padding: var(--wp-space-400);
    border-radius: var(--wp-radius-xl);
    background: var(--wp-sys-surface-raised);
    color: var(--wp-sys-text-primary);
    box-shadow: var(--wp-elevation-2-shadow);
  }
</style>
