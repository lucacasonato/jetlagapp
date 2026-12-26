<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import FlowDemo from "./FlowDemo.svelte";
  import FlowStepper from "./FlowStepper.svelte";

  const { Story } = defineMeta({
    title: "Flow/FlowStepper",
    component: FlowStepper,
    parameters: { status: "beta" },
  });
</script>

<!-- The first step, no back button. The interaction tests step through it. -->
<Story name="Default">
  {#snippet template()}
    <FlowDemo />
  {/snippet}
</Story>

<!-- In the middle, with a back button. -->
<Story name="Second step">
  {#snippet template()}
    <FlowDemo start={1} />
  {/snippet}
</Story>

<!-- The last step, and a step that needs attention. The visual baseline. -->
<Story name="Last step with an error">
  {#snippet template()}
    <FlowDemo start={3} errorAt={1} />
  {/snippet}
</Story>

<!-- In a screen whose top bar has the back button: no back slot, the title starts at the content edge. -->
<Story name="Under a top bar">
  {#snippet template()}
    <FlowDemo start={1} withBack={false} backSlot={false} />
  {/snippet}
</Story>
