<!--
  Related actions, one next to the other (04 §5.2). Spaced, each button keeps
  its own shape (iOS capsules). Connected, they share edges and only the outer
  corners stay round (Android's connected button group). `label` names the
  group for assistive technology. It does not move focus: each button is a tab
  stop.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import type { TextContent } from "../msg.ts";

  interface Props {
    label: TextContent;
    orientation?: "horizontal" | "vertical";
    connected?: boolean;
    /** The buttons stretch to share the width. */
    fill?: boolean;
    children: Snippet;
  }

  const {
    label,
    orientation = "horizontal",
    connected = false,
    fill = false,
    children,
  }: Props = $props();

  const messages = getMessagesContext();
</script>

<div
  class="group"
  role="group"
  aria-label={messages.resolve(label)}
  data-orientation={orientation}
  data-connected={connected || undefined}
  data-fill={fill || undefined}
>
  {@render children()}
</div>

<style>
  .group {
    display: inline-flex;
    flex-wrap: wrap;
    gap: var(--wp-space-200);
    max-inline-size: 100%;
  }

  .group[data-orientation="vertical"] {
    flex-direction: column;
    align-items: stretch;
  }

  .group[data-fill] {
    display: flex;
  }

  .group[data-fill] > :global(*) {
    flex: 1 1 0;
  }

  .group[data-connected] {
    gap: 2px;
  }

  /* Connected: inner corners are small, outer corners keep the button radius. */
  .group[data-connected][data-orientation="horizontal"] > :global(.wp-button) {
    border-radius: var(--wp-radius-xs);
  }

  .group[data-connected][data-orientation="horizontal"] > :global(.wp-button:first-child) {
    border-start-start-radius: var(--wp-radius-button);
    border-end-start-radius: var(--wp-radius-button);
  }

  .group[data-connected][data-orientation="horizontal"] > :global(.wp-button:last-child) {
    border-start-end-radius: var(--wp-radius-button);
    border-end-end-radius: var(--wp-radius-button);
  }

  .group[data-connected][data-orientation="vertical"] > :global(.wp-button) {
    border-radius: var(--wp-radius-xs);
  }

  .group[data-connected][data-orientation="vertical"] > :global(.wp-button:first-child) {
    border-start-start-radius: var(--wp-radius-button);
    border-start-end-radius: var(--wp-radius-button);
  }

  .group[data-connected][data-orientation="vertical"] > :global(.wp-button:last-child) {
    border-end-start-radius: var(--wp-radius-button);
    border-end-end-radius: var(--wp-radius-button);
  }

  /* The pressed shape morph would break the shared edge. */
  .group[data-connected] > :global(.wp-button:has(.pressable:active)) {
    border-radius: var(--wp-radius-xs);
  }
</style>
