<!--
  Children in a row with a token gap (04 §5.1). The row follows the text
  direction. With `wrap` it breaks onto new lines instead of overflowing,
  which is what keeps it usable at large font scales.
-->
<script lang="ts">
  import Layout from "./Layout.svelte";
  import type { LayoutProps } from "./layout.ts";

  interface Props extends LayoutProps {
    wrap?: boolean;
  }

  const { wrap = true, ...props }: Props = $props();
</script>

<Layout display="inline" {wrap} {...props} />
