<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import AnchoredDemo from "./AnchoredDemo.svelte";
  import Tooltip from "./Tooltip.svelte";

  const { Story } = defineMeta({
    title: "Overlays/Tooltip",
    component: Tooltip,
    parameters: { status: "beta" },
  });
</script>

<!-- Shows on keyboard focus and on hover. The text is always the control's description. -->
<Story name="Default">
  {#snippet template()}
    <AnchoredDemo kind="tooltip" />
  {/snippet}
</Story>
