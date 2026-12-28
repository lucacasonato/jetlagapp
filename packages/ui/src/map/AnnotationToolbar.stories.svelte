<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import AnnotationToolbar from "./AnnotationToolbar.svelte";
  import ToolbarDemo from "./ToolbarDemo.svelte";

  const { Story } = defineMeta({
    title: "Map/AnnotationToolbar",
    component: AnnotationToolbar,
    parameters: { status: "beta" },
  });
</script>

<!-- The six tools. On a phone-sized map a bar at the bottom, where the thumb is; on a wide map a rail at the top start, across from the map controls. The map here is a stand-in. -->
<Story name="Default">
  {#snippet template()}
    <ToolbarDemo />
  {/snippet}
</Story>

<!-- A tool is on: it is pressed, the row above says what to do, and Undo and Done are there. -->
<Story name="ToolOn">
  {#snippet template()}
    <ToolbarDemo tool="area" canUndo />
  {/snippet}
</Story>

<!-- Measuring: the distance along the points, in the room's units, read out politely as it changes. -->
<Story name="Measuring">
  {#snippet template()}
    <ToolbarDemo tool="measure" canUndo measured={1234} />
  {/snippet}
</Story>

<!-- An annotation is selected and no tool is on: the row names it and offers Edit, Delete and Close. -->
<Story name="Selection">
  {#snippet template()}
    <ToolbarDemo selection="Meet at the fountain" canUndo />
  {/snippet}
</Story>
