<!--
  Story harness: shows a hover, a press or the keyboard focus ring without a
  pointer, so a story can put every state of a control on the page at once,
  and a screenshot of it is the same on every run (04 §6.4). Not part of the
  design system.

  Storybook has no pseudo-state add-on here, so the state is set the way the
  state layer sets it: `data-hover` or `data-press` on the layer that is the
  first child of the host. A `target` is a selector for the hosts (`.pressable`,
  `.wp-split-row`, `.chip`), `index` picks one of the matches. Focus moves the
  real focus to the element; the page has had no pointer, so it is a keyboard
  focus and the ring shows.
-->
<script lang="ts">
  import type { Snippet } from "svelte";

  interface Forced {
    readonly target: string;
    readonly state: "hover" | "press";
    readonly index?: number;
  }

  interface Props {
    forced?: readonly Forced[];
    /** A selector for the element that takes keyboard focus. */
    focus?: string | undefined;
    focusIndex?: number;
    children: Snippet;
  }

  const { forced = [], focus, focusIndex = 0, children }: Props = $props();

  let root = $state<HTMLElement>();

  $effect(() => {
    if (root === undefined) return;
    for (const item of forced) {
      const host = root.querySelectorAll(item.target)[item.index ?? 0];
      const layer = host?.querySelector(":scope > .wp-state-layer");
      layer?.toggleAttribute(`data-${item.state}`, true);
    }
    if (focus !== undefined) {
      // The ring is for the keyboard (`data-input`, 04 §2.11).
      document.documentElement.setAttribute("data-input", "keyboard");
      root.querySelectorAll<HTMLElement>(focus)[focusIndex]?.focus();
    }
  });
</script>

<div class="forced" bind:this={root}>{@render children()}</div>

<style>
  .forced {
    display: contents;
  }
</style>
