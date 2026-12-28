<!--
  Story harness: the annotation list on its own, with the selection a screen
  would hold and the last edit or delete press on the page for the tests.
-->
<script lang="ts">
  import { type StoryMap, storyAnnotations } from "../storydata-map.ts";
  import AnnotationList from "./AnnotationList.svelte";

  interface Props {
    map: StoryMap;
    empty?: boolean;
    selected?: string | undefined;
  }

  const { map, empty = false, selected: start }: Props = $props();

  const annotations = $derived(empty ? [] : storyAnnotations(map));
  const names = $derived(new Map(map.scene.stations.features.map((f) => [f.properties.id, f.properties.name])));
  // svelte-ignore state_referenced_locally
  let selected = $state<string | undefined>(start);
  let last = $state("");
</script>

<div class="list" data-selected={selected} data-last={last}>
  <AnnotationList
    {annotations}
    {selected}
    stationName={(id) => names.get(id)}
    onSelect={(id) => (selected = id)}
    onEdit={(id) => (last = `edit ${id}`)}
    onDelete={(id) => (last = `delete ${id}`)}
  />
</div>

<style>
  .list {
    max-inline-size: 32rem;
  }
</style>
