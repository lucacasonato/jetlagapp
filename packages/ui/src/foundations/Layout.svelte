<!--
  The one implementation behind Box, Stack, Inline and Grid (04 §5.1). All
  spacing is a token step, and every dimension is logical, so layouts mirror
  in right-to-left text. Use the four public components, not this one.
-->
<script lang="ts">
  import type { LayoutProps } from "./layout.ts";
  import { spaceVar } from "./space.ts";

  interface Props extends LayoutProps {
    display: "block" | "stack" | "inline" | "grid";
    wrap?: boolean;
    columns?: number | undefined;
    minColumn?: "card" | "tile" | undefined;
  }

  const {
    display,
    as = "div",
    padding,
    paddingInline,
    paddingBlock,
    gap,
    align,
    justify,
    grow = false,
    wrap = false,
    columns,
    minColumn,
    role,
    id,
    labelledby,
    children,
  }: Props = $props();
</script>

<svelte:element
  this={as}
  {id}
  {role}
  aria-labelledby={labelledby}
  class={["layout", grow && "grow", wrap && "wrap"]}
  data-display={display}
  data-align={align}
  data-justify={justify}
  data-min-column={minColumn}
  style:--wp-layout-pi={spaceVar(paddingInline ?? padding)}
  style:--wp-layout-pb={spaceVar(paddingBlock ?? padding)}
  style:--wp-layout-gap={spaceVar(gap)}
  style:--wp-layout-columns={columns}
>
  {@render children()}
</svelte:element>

<style>
  .layout {
    box-sizing: border-box;
    min-inline-size: 0;
    /* Own defaults, so a Stack inside a padded Stack does not inherit its
       padding, gap or columns. The inline style of a set prop wins. */
    --wp-layout-pi: 0px;
    --wp-layout-pb: 0px;
    --wp-layout-gap: 0px;
    --wp-layout-columns: 1;
    padding-inline: var(--wp-layout-pi);
    padding-block: var(--wp-layout-pb);
  }

  ul.layout,
  ol.layout {
    margin: 0;
    list-style: none;
  }

  .grow {
    flex: 1 1 0;
  }

  [data-display="stack"],
  [data-display="inline"] {
    display: flex;
    gap: var(--wp-layout-gap);
  }

  [data-display="stack"] {
    flex-direction: column;
  }

  [data-display="inline"] {
    flex-direction: row;
  }

  [data-display="inline"].wrap {
    flex-wrap: wrap;
  }

  [data-display="grid"] {
    display: grid;
    grid-template-columns: repeat(var(--wp-layout-columns), minmax(0, 1fr));
    gap: var(--wp-layout-gap);
  }

  /* At most `columns` columns, each at least the minimum wide. */
  [data-display="grid"][data-min-column] {
    --wp-layout-share: calc(
      (100% - (var(--wp-layout-columns) - 1) * var(--wp-layout-gap)) /
        var(--wp-layout-columns)
    );
    grid-template-columns: repeat(
      auto-fill,
      minmax(min(100%, max(var(--wp-layout-min), var(--wp-layout-share))), 1fr)
    );
  }

  [data-min-column="card"] {
    --wp-layout-min: 20rem;
  }

  [data-min-column="tile"] {
    --wp-layout-min: 7rem;
  }

  [data-align="start"] {
    align-items: start;
  }

  [data-align="center"] {
    align-items: center;
  }

  [data-align="end"] {
    align-items: end;
  }

  [data-align="stretch"] {
    align-items: stretch;
  }

  [data-align="baseline"] {
    align-items: baseline;
  }

  [data-justify="start"] {
    justify-content: start;
  }

  [data-justify="center"] {
    justify-content: center;
  }

  [data-justify="end"] {
    justify-content: end;
  }

  [data-justify="between"] {
    justify-content: space-between;
  }
</style>
