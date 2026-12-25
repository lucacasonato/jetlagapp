<!--
  Children in equal columns with a token gap (04 §5.1). With `minColumn`
  the columns never get narrower than a card or a tile: on a narrow screen
  there are fewer of them.
-->
<script lang="ts">
  import Layout from "./Layout.svelte";
  import type { LayoutProps } from "./layout.ts";

  interface Props extends LayoutProps {
    columns?: number;
    minColumn?: "card" | "tile" | undefined;
  }

  const { columns = 2, minColumn, ...props }: Props = $props();
</script>

<Layout display="grid" {columns} {minColumn} {...props} />
