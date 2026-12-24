<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import CoachDemo from "./CoachDemo.svelte";
  import CoachMark from "./CoachMark.svelte";

  const { Story } = defineMeta({
    title: "Flow/CoachMark",
    component: CoachMark,
    parameters: { status: "beta" },
  });
</script>

<!-- Closed, with the button that shows it. -->
<Story name="Trigger">
  {#snippet template()}
    <CoachDemo />
  {/snippet}
</Story>

<!-- Open next to its anchor. The visual baseline. -->
<Story name="Open">
  {#snippet template()}
    <CoachDemo initiallyOpen />
  {/snippet}
</Story>

<!-- One of a tour: "1 of 2" and a Next button. -->
<Story name="Tour">
  {#snippet template()}
    <CoachDemo initiallyOpen tour />
  {/snippet}
</Story>
