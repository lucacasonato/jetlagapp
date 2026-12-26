<!--
  Story harness: the layer list with the state a screen holds, and a button
  that opens it.
-->
<script lang="ts">
  import { defaultVisible, type LayerAvailability, layerGroups, type MapLayerId } from "@jetlag/map";
  import Button from "../actions/Button.svelte";
  import type { StoryMap } from "../storydata-map.ts";
  import LayerToggle from "./LayerToggle.svelte";

  interface Props {
    map: StoryMap;
    view?: "seeker" | "hider";
    inline?: boolean;
  }

  const { map, view = "seeker", inline = false }: Props = $props();

  const available = $derived<LayerAvailability>(
    view === "seeker"
      ? { players: ["self", "team", "seekers"], zones: ["revealed"] }
      : { players: ["self", "seekers"], zones: ["own", "preview", "revealed"] },
  );
  const groups = $derived(layerGroups(map.scene, available));
  let chosen = $state<ReadonlySet<MapLayerId> | undefined>();
  const values = $derived(chosen ?? defaultVisible(groups));
  // svelte-ignore state_referenced_locally
  let open = $state(!inline);
  let anchor = $state<HTMLElement>();

  function update(ids: readonly MapLayerId[], on: boolean): void {
    const next = new Set(values);
    for (const id of ids) {
      if (on) next.add(id);
      else next.delete(id);
    }
    chosen = next;
  }
</script>

{#if !inline}
  <span bind:this={anchor}>
    <Button label={{ key: "maps.layerToggle.title" }} variant="secondary" icon="map.layers" onPress={() => (open = !open)} />
  </span>
{/if}
<LayerToggle
  {groups}
  {values}
  {inline}
  bind:open
  {anchor}
  onChange={(id, on) => update([id], on)}
  onGroup={update}
/>
