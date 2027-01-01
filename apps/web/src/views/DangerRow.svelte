<!--
  A plain destructive row (04 §5.2): red text on no fill, the way the settings
  lists of iOS and Android end. It asks nothing itself: what it opens asks.
  A view.
-->
<script lang="ts">
  import { Text, type TextContent } from "@jetlag/ui";

  interface Props {
    label: TextContent;
    onPress: () => void;
    /** The test id of the row. */
    name?: string | undefined;
  }

  const { label, onPress, name }: Props = $props();
</script>

<button class="row" type="button" data-testid={name} onclick={onPress}>
  <Text msg={label} role="body" tone="inherit" />
</button>

<style>
  .row {
    display: flex;
    align-items: center;
    box-sizing: border-box;
    inline-size: 100%;
    min-block-size: var(--wp-size-target-min);
    padding-inline: var(--wp-space-300);
    border: 0;
    border-radius: var(--wp-radius-md);
    background: transparent;
    color: var(--wp-sys-status-danger-fg);
    font: inherit;
    text-align: start;
    cursor: pointer;
  }

  .row:hover {
    background: var(--wp-sys-surface-sunken);
  }

  .row:focus-visible {
    outline: var(--wp-focus-width) solid var(--wp-sys-focus-ring);
    outline-offset: 2px;
  }
</style>
