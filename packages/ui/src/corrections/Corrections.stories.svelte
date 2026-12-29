<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import CorrectionsDemo from "./CorrectionsDemo.svelte";
  import CorrectionsPanel from "./CorrectionsPanel.svelte";

  const { Story } = defineMeta({
    title: "Corrections/CorrectionsPanel",
    component: CorrectionsPanel,
    parameters: { status: "beta" },
  });
</script>

<!-- A request waits on the viewer, and a dispute is open. Approve and Reject close the request. -->
<Story name="Open">
  {#snippet template()}
    <CorrectionsDemo />
  {/snippet}
</Story>

<!-- The viewer's own request: they can only withdraw it. -->
<Story name="Mine">
  {#snippet template()}
    <CorrectionsDemo scenario="mine" />
  {/snippet}
</Story>

<!-- Five minutes on, the host can decide a deadlock. The override is a hold. -->
<Story name="Host override">
  {#snippet template()}
    <CorrectionsDemo scenario="override" />
  {/snippet}
</Story>

<!-- Before that, the host sees when the override opens. -->
<Story name="Override later">
  {#snippet template()}
    <CorrectionsDemo scenario="overrideLater" />
  {/snippet}
</Story>

<!-- What was decided stays in the list: applied, applied by the host, rejected, a settled dispute. -->
<Story name="Closed">
  {#snippet template()}
    <CorrectionsDemo scenario="closed" />
  {/snippet}
</Story>

<!-- Nothing was asked yet. -->
<Story name="Empty">
  {#snippet template()}
    <CorrectionsDemo scenario="empty" />
  {/snippet}
</Story>

<!-- The viewer's request is on its way, or the rules turned it down. -->
<Story name="Sending">
  {#snippet template()}
    <CorrectionsDemo scenario="sending" />
  {/snippet}
</Story>

<Story name="Refused">
  {#snippet template()}
    <CorrectionsDemo scenario="refused" />
  {/snippet}
</Story>
