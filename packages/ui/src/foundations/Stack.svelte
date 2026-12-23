<!-- Children in a column with a token gap (04 §5.1). -->
<script lang="ts">
  import Layout from "./Layout.svelte";
  import type { LayoutProps } from "./layout.ts";

  const props: LayoutProps = $props();
</script>

<Layout display="stack" {...props} />
