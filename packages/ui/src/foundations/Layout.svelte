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
    padding-inline: var(--wp-layout-pi, 0);
    padding-block: var(--wp-layout-pb, 0);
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
    gap: var(--wp-layout-gap, 0);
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
    grid-template-columns: repeat(var(--wp-layout-columns, 1), minmax(0, 1fr));
    gap: var(--wp-layout-gap, 0);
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
