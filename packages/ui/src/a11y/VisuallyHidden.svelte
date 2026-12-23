<!--
  Content for assistive technology only (04 §5.1): it is in the page and the
  accessibility tree, and takes no room.
-->
<script lang="ts">
  import type { Snippet } from "svelte";

  interface Props {
    as?: "span" | "div";
    id?: string | undefined;
    children: Snippet;
  }

  const { as = "span", id, children }: Props = $props();
</script>

<svelte:element this={as} {id} class="visually-hidden">
  {@render children()}
</svelte:element>

<style>
  .visually-hidden {
    position: absolute;
    inline-size: 1px;
    block-size: 1px;
    margin: -1px;
    padding: 0;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
    border: 0;
  }
</style>
