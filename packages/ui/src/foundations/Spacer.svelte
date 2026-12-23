<!--
  Empty space inside a Stack or an Inline (04 §5.1). With a `size` it is a
  fixed token step. Without one it takes all the free space.
-->
<script lang="ts">
  import { type Space, spaceVar } from "./space.ts";

  interface Props {
    size?: Space | undefined;
  }

  const { size }: Props = $props();
</script>

<span
  class={["spacer", size === undefined && "flexible"]}
  aria-hidden="true"
  style:--wp-spacer-size={spaceVar(size)}
></span>

<style>
  .spacer {
    display: block;
    flex: none;
    inline-size: var(--wp-spacer-size, 0);
    block-size: var(--wp-spacer-size, 0);
  }

  .flexible {
    flex: 1 1 0;
  }
</style>
