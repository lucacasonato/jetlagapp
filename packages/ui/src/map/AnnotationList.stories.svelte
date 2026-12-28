<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import AnnotationList from "./AnnotationList.svelte";
  import ListDemo from "./ListDemo.svelte";
  import StoryMap from "./StoryMap.svelte";

  const { Story } = defineMeta({
    title: "Map/AnnotationList",
    component: AnnotationList,
    parameters: { status: "beta" },
  });
</script>

<!-- The text alternative to the drawing: one row per annotation, named by a sentence. A press selects it on the map; Edit and Delete are in each row's menu. The pin that is not synced yet says so. -->
<Story name="Default">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <ListDemo {map} selected="ann_00000000-0000-4000-8000-000000000005" />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>

<!-- No annotations yet. -->
<Story name="Empty">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <ListDemo {map} empty />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>
