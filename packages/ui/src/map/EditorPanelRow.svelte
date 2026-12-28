<!--
  Story harness: several editor panels side by side, for the stories that
  show a few states at once. Not part of the design system.
-->
<script lang="ts">
  import type { Snippet } from "svelte";

  const { children }: { children: Snippet } = $props();
</script>

<div class="row">{@render children()}</div>

<style>
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    gap: var(--wp-space-400);
  }
</style>
