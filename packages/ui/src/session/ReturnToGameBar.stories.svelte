<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import ReturnToGameBar from "./ReturnToGameBar.svelte";
  import SessionDemo from "./SessionDemo.svelte";

  const { Story } = defineMeta({
    title: "Session/ReturnToGameBar",
    component: ReturnToGameBar,
    parameters: { status: "beta" },
  });
</script>

<!-- A live game. The interaction tests press it. -->
<Story name="Live">
  {#snippet template()}
    <SessionDemo part="bar" />
  {/snippet}
</Story>

<!-- A question is waiting and an answer has not been delivered. The visual baseline. -->
<Story name="Pending">
  {#snippet template()}
    <SessionDemo part="bar" pendingQuestion pendingDelivery />
  {/snippet}
</Story>

<Story name="Paused">
  {#snippet template()}
    <SessionDemo part="bar" returnState="paused" />
  {/snippet}
</Story>

<Story name="Resting">
  {#snippet template()}
    <SessionDemo part="bar" returnState="resting" />
  {/snippet}
</Story>
