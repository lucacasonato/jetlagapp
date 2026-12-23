<!--
  A text button for the actions inside Dialog, Banner, Toast, EmptyState and
  ErrorState. Not public. It is a stand-in for `Button` (DS-04a): the
  containers take actions as data (`{ label, onPress, variant }`), so swapping
  the stand-in for `Button` changes this file only.
  TODO(DS-04a): render `Button` instead.
-->
<script lang="ts">
  import type { TextContent } from "../msg.ts";
  import Pressable from "../foundations/Pressable.svelte";
  import Text from "../foundations/Text.svelte";

  interface Props {
    label: TextContent;
    onPress?: (() => void) | undefined;
    variant?: "primary" | "secondary" | "text" | "destructive";
    /** Gets focus when the layer around it opens. */
    initialFocus?: boolean;
    disabled?: boolean;
    busy?: boolean;
    /** Fill the available width. */
    block?: boolean;
  }

  const {
    label,
    onPress,
    variant = "secondary",
    initialFocus = false,
    disabled = false,
    busy = false,
    block = false,
  }: Props = $props();
</script>

<span
  class={["action", block && "block"]}
  data-variant={variant}
  data-initial-focus={initialFocus ? "" : undefined}
>
  <Pressable {onPress} {disabled} {busy} radius="pill">
    <span class="face"><Text msg={label} role="button" tone="inherit" /></span>
  </Pressable>
</span>

<style>
  .action {
    display: inline-flex;
    --wp-pressable-bg: var(--wp-accent-container);
    --wp-pressable-fg: var(--wp-on-accent-container);
  }

  .action.block {
    display: flex;
    flex: 1;
  }

  .action.block :global(.pressable) {
    flex: 1;
  }

  .action[data-variant="primary"] {
    --wp-pressable-bg: var(--wp-accent-solid);
    --wp-pressable-fg: var(--wp-on-accent-solid);
  }

  /* A container can set `--wp-action-fg` (to `currentColor`, say) for its own surface. */
  .action[data-variant="text"] {
    --wp-pressable-bg: transparent;
    --wp-pressable-fg: var(--wp-action-fg, var(--wp-accent));
  }

  .action[data-variant="destructive"] {
    --wp-pressable-bg: var(--wp-sys-status-danger-container);
    --wp-pressable-fg: var(--wp-sys-status-danger-fg);
  }

  /* A busy button keeps full contrast; aria-busy and the cursor say it is working.
     TODO(DS-04a): the real Button shows a spinner. */
  .action :global(.pressable[aria-busy="true"]) {
    opacity: 1;
  }

  .face {
    padding-inline: var(--wp-space-400);
    padding-block: var(--wp-space-200);
  }
</style>
