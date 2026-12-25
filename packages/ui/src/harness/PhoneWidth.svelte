<!--
  Story harness: holds its content to the width of a small phone (360 px at
  the default text size), whatever the frame, so a story can show the phone
  layout of a component next to a wide one.
-->
<script lang="ts">
  import type { Snippet } from "svelte";

  interface Props {
    children: Snippet;
  }

  const { children }: Props = $props();
</script>

<div class="phone" data-testid="phone">
  {@render children()}
</div>

<style>
  .phone {
    box-sizing: border-box;
    inline-size: 22.5rem;
    max-inline-size: 100%;
    padding-inline: var(--wp-space-400);
    --carousel-bleed: var(--wp-space-400);
    margin-inline: auto;
    border: var(--wp-border-frame-chip) dashed var(--wp-sys-border-default);
  }
</style>
