<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import CorrectionFlow from "./CorrectionFlow.svelte";
  import FlowDemo from "./FlowDemo.svelte";

  const { Story } = defineMeta({
    title: "Corrections/CorrectionFlow",
    component: CorrectionFlow,
    parameters: { status: "beta" },
  });
</script>

<!-- Three steps: what is wrong, which one and the new value, why. Send logs the choices. -->
<Story name="Interactive">
  {#snippet template()}
    <FlowDemo />
  {/snippet}
</Story>

<!-- A time credit or debit: the direction and the length. -->
<Story name="Clock">
  {#snippet template()}
    <FlowDemo kind="adjust_clock" />
  {/snippet}
</Story>

<!-- No connection: the request waits in the outbox and goes out later. -->
<Story name="Offline">
  {#snippet template()}
    <FlowDemo kind="adjust_clock" last offline />
  {/snippet}
</Story>

<!-- The rules turned the request down. -->
<Story name="Refused">
  {#snippet template()}
    <FlowDemo kind="adjust_clock" last failed />
  {/snippet}
</Story>
