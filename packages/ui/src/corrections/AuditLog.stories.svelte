<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import AuditDemo from "./AuditDemo.svelte";
  import AuditLog from "./AuditLog.svelte";

  const { Story } = defineMeta({
    title: "Corrections/AuditLog",
    component: AuditLog,
    parameters: { status: "beta" },
  });
</script>

<!-- Every event the viewer may see. The answer a correction replaced stays, marked. -->
<Story name="Log">
  {#snippet template()}
    <AuditDemo />
  {/snippet}
</Story>

<!-- Only the corrections and the disputes. -->
<Story name="Corrections only">
  {#snippet template()}
    <AuditDemo filter="corrections" />
  {/snippet}
</Story>

<Story name="Empty">
  {#snippet template()}
    <AuditDemo empty />
  {/snippet}
</Story>
