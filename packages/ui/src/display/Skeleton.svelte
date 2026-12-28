<!--
  A placeholder for content that is loading (04 §5.3). The container is
  `aria-busy` and holds the text "Loading" for assistive technology, and the
  shapes are decoration. The shimmer stops with reduced motion, leaving flat
  blocks. Pick the shape that matches what will arrive.
-->
<script lang="ts">
  import VisuallyHidden from "../a11y/VisuallyHidden.svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import type { TextContent } from "../msg.ts";

  interface Props {
    shape?: "text" | "avatar" | "card" | "map";
    /** Number of lines for `text`. */
    lines?: number;
    /** Replaces "Loading", for example "Loading players". */
    label?: TextContent | undefined;
  }

  const { shape = "text", lines = 3, label }: Props = $props();

  const messages = getMessagesContext();
  const rows = $derived(Array.from({ length: Math.max(1, lines) }, (_, index) => index));
</script>

<div class="skeleton" data-shape={shape} aria-busy="true">
  {#if shape === "text"}
    {#each rows as row (row)}
      <span class="block line" data-last={row === rows.length - 1 && rows.length > 1 || undefined}></span>
    {/each}
  {:else}
    <span class="block"></span>
  {/if}
  <VisuallyHidden>{label === undefined ? messages.ui.loading : messages.resolve(label)}</VisuallyHidden>
</div>

<style>
  .skeleton {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
    box-sizing: border-box;
  }

  .block {
    display: block;
    background-color: var(--wp-sys-surface-sunken);
    background-image: linear-gradient(
      90deg,
      transparent 0%,
      color-mix(in srgb, var(--wp-sys-text-primary) 8%, transparent) 50%,
      transparent 100%
    );
    background-repeat: no-repeat;
    background-size: 60% 100%;
    /* The 60%-wide highlight starts fully off the left edge (-150%) and ends
       fully off the right (250%), so the loop restarts on an empty block. */
    background-position: -150% 0;
    animation: shimmer calc(var(--wp-motion-duration-deliberate) * 5) linear infinite;
  }

  .line {
    block-size: 1em;
    border-radius: var(--wp-radius-xs);
  }

  .line[data-last] {
    inline-size: 60%;
  }

  [data-shape="avatar"] .block {
    inline-size: var(--wp-size-avatar-md);
    block-size: var(--wp-size-avatar-md);
    border-radius: 50%;
  }

  [data-shape="card"] .block {
    block-size: 8rem;
    border-radius: var(--wp-radius-card);
  }

  [data-shape="map"] .block {
    block-size: 14rem;
    border-radius: var(--wp-radius-md);
  }

  @keyframes shimmer {
    to {
      background-position: 250% 0;
    }
  }
</style>
