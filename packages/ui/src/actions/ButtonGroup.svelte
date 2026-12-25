<!--
  Related actions, one next to the other (04 §5.2). `label` names the group for
  assistive technology. It does not move focus: each button is a tab stop.

  Spaced, each button keeps its own shape. `connected` is the look's own
  grouping:

  - Android: a connected button group. Gaps of 2 px, the inner corners small
    and the outer corners round. The pressed button does not morph.
  - Web: a joined group. The outlined buttons share one border where they
    meet, and only the outer corners are round.
  - iOS has no joined group, so `connected` draws separate capsules, as the
    system's own button rows do.

  A vertical group is a stack of actions (primary on top): the buttons share
  one width and are never joined on any look.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { useLook } from "../context/look.ts";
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
  const look = useLook();
  const joined = $derived(
    connected && look.value !== "ios" && orientation === "horizontal",
  );
</script>

<div
  class="group"
  role="group"
  aria-label={messages.resolve(label)}
  data-look={look.value}
  data-orientation={orientation}
  data-connected={joined || undefined}
  data-fill={fill || undefined}
>
  {@render children()}
</div>

<style>
  .group {
    --wp-group-outer: var(--wp-radius-button);
    /* M3 connected groups: small inner corners, not hairline ones. */
    --wp-group-inner: var(--wp-radius-sm);
    display: inline-flex;
    flex-wrap: wrap;
    align-items: stretch;
    gap: var(--wp-space-200);
    max-inline-size: 100%;
  }

  .group[data-orientation="vertical"] {
    flex-direction: column;
    flex-wrap: nowrap;
  }

  .group[data-fill] {
    display: flex;
  }

  /* Text-only buttons share the room by their content, so a label does not
     wrap while another has space to spare. */
  .group[data-fill] > :global(*) {
    flex: 1 1 auto;
  }

  .group[data-fill][data-orientation="vertical"] > :global(*) {
    flex: 0 0 auto;
  }

  /* Joined. The outer corners are round; the radius is half the button's own
     height, never the 9999px of the pill token, which would round the whole
     first and last button into a half circle. */
  /* Labels are one line, so a connected group that runs out of room wraps
     (with the normal row gap) rather than cutting every label short. */
  .group[data-connected] {
    gap: var(--wp-space-200) 2px;
  }

  .group[data-connected][data-look="android"] > :global(.wp-button) {
    --wp-group-outer: calc(var(--wp-button-min) / 2);
  }

  .group[data-connected][data-look="web"] {
    --wp-group-inner: 0px;
  }

  .group[data-connected] > :global(.wp-button) {
    --wp-press-morph: none;
    border-radius: var(--wp-group-inner);
  }

  .group[data-connected] > :global(.wp-button:first-child) {
    border-start-start-radius: var(--wp-group-outer);
    border-end-start-radius: var(--wp-group-outer);
  }

  .group[data-connected] > :global(.wp-button:last-child) {
    border-start-end-radius: var(--wp-group-outer);
    border-end-end-radius: var(--wp-group-outer);
  }

  /* Web: two outlined buttons that meet draw one border, not two. The second
     covers the first's edge exactly. The one that is hovered or focused is
     raised so its whole outline shows. */
  .group[data-connected][data-look="web"] > :global(.wp-button[data-variant="secondary"] + .wp-button[data-variant="secondary"]) {
    margin-inline-start: calc(-2px - var(--wp-border-frame-chip));
  }

  .group[data-connected][data-look="web"] > :global(.wp-button:hover),
  .group[data-connected][data-look="web"] > :global(.wp-button:focus-within) {
    z-index: 1;
  }
</style>
