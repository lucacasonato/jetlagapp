<!--
  A line between things (04 §5.3). Decorative: it is not in the accessibility
  tree. `inset` starts the line at the content edge of a list row instead of
  the container edge, and ends at the same inset on the other side: the row sets `--wp-divider-inset` to where its text
  starts, and without it the inset is one step of the space scale. `vertical`
  separates items in a row.

  The line is a hairline of the text colour at low strength, so it shows on
  every surface and in every theme. Sunlight draws it in the default border.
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
    background: var(
      --wp-divider-color,
      color-mix(in srgb, var(--wp-sys-text-primary) 18%, transparent)
    );
  }

  :global([data-theme="sunlight"]) .divider {
    background: var(--wp-sys-border-default);
  }

  .inset {
    margin-inline: var(--wp-divider-inset, var(--wp-space-400)) var(--wp-space-400);
  }

  .vertical {
    block-size: auto;
    inline-size: 1px;
    align-self: stretch;
  }
</style>
