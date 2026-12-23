<!--
  A line between things (04 §5.3). Decorative: it is not in the accessibility
  tree. `inset` starts the line at the content edge of a list row instead of
  the container edge. `vertical` separates items in a row.
-->
<script lang="ts">
  interface Props {
    inset?: boolean;
    vertical?: boolean;
  }

  const { inset = false, vertical = false }: Props = $props();
</script>

<div class={["divider", inset && "inset", vertical && "vertical"]} aria-hidden="true"></div>

<style>
  .divider {
    flex: none;
    block-size: 1px;
    background: var(--wp-sys-border-subtle);
  }

  :global([data-theme="sunlight"]) .divider {
    background: var(--wp-sys-border-default);
  }

  .inset {
    margin-inline-start: var(--wp-space-400);
  }

  .vertical {
    block-size: auto;
    inline-size: 1px;
    align-self: stretch;
  }
</style>
