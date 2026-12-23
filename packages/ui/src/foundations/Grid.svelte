<!-- Children in equal columns with a token gap (04 §5.1). -->
<script lang="ts">
  import Layout from "./Layout.svelte";
  import type { LayoutProps } from "./layout.ts";

  interface Props extends LayoutProps {
    columns?: number;
  }

  const { columns = 2, ...props }: Props = $props();
</script>

<Layout display="grid" {columns} {...props} />
