<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import Dialog from "./Dialog.svelte";
  import DialogDemo from "./DialogDemo.svelte";

  const { Story } = defineMeta({
    title: "Overlays/Dialog",
    component: Dialog,
    parameters: { status: "beta" },
  });
</script>

<!-- Closed, with the button that opens it. The interaction tests start here. -->
<Story name="Trigger">
  {#snippet template()}
    <DialogDemo />
  {/snippet}
</Story>

<!-- A plain decision, open. The visual baseline. -->
<Story name="Open">
  {#snippet template()}
    <DialogDemo initiallyOpen />
  {/snippet}
</Story>

<!-- Destructive: the warning icon, alertdialog semantics, focus on "Keep playing". -->
<Story name="Destructive">
  {#snippet template()}
    <DialogDemo initiallyOpen destructive />
  {/snippet}
</Story>

<!-- Not dismissible: Escape does nothing, only the actions close it. -->
<Story name="Not dismissible">
  {#snippet template()}
    <DialogDemo initiallyOpen dismissible={false} />
  {/snippet}
</Story>
