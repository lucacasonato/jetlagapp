<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import DayStartTakeover from "./DayStartTakeover.svelte";

  const { Story } = defineMeta({
    title: "Pause/DayStartTakeover",
    component: DayStartTakeover,
    parameters: { status: "beta" },
  });
</script>

<!-- The moment a game day starts. -->
<Story name="Open">
  {#snippet template()}
    <DayStartTakeover day={2} />
  {/snippet}
</Story>
