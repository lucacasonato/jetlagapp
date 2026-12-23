<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import AnchoredDemo from "./AnchoredDemo.svelte";
  import Popover from "./Popover.svelte";

  const { Story } = defineMeta({
    title: "Overlays/Popover",
    component: Popover,
    parameters: { status: "beta" },
  });
</script>

<Story name="Trigger">
  {#snippet template()}
    <AnchoredDemo kind="popover" />
  {/snippet}
</Story>

<!-- Open under its anchor. In a window narrower than 600 px it is a sheet instead. -->
<Story name="Open">
  {#snippet template()}
    <AnchoredDemo kind="popover" initiallyOpen />
  {/snippet}
</Story>
