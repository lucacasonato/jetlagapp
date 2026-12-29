<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import MapEditorShell from "./MapEditorShell.svelte";
  import MapEditorDemo from "./MapEditorDemo.svelte";
  import MapEditorNewDemo from "./MapEditorNewDemo.svelte";
  import StoryMap from "./StoryMap.svelte";

  const { Story } = defineMeta({
    title: "Map/MapEditorShell",
    component: MapEditorShell,
    parameters: { status: "beta" },
  });
</script>

<!-- A new map, before its first build: the hosted world map (OpenFreeMap's tiles in our basemap's colours) with its credits, to pan and zoom anywhere. The border step finds a place or draws one; Build draft says why it waits until there is a border. -->
<Story name="NewMap">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <MapEditorNewDemo {map} />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>

<!-- A new map after a search for "Monaco": the places found, the first one drawn dashed on the world map, each to add or to cut out. -->
<Story name="NewMapSearched">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <MapEditorNewDemo {map} searched />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>

<!-- The border step on the Monaco draft: the imported country, a drawn area and a cut-out (hatched, dashed red). The panel is a side panel on a wide editor and a bottom sheet on a phone; the steps are a column or a strip. -->
<Story name="Border">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <MapEditorDemo {map} step="border" />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>

<!-- The border while a build runs: its progress arrives every quarter second. Zoom in and the map stays where it was put. -->
<Story name="BorderBuilding">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <MapEditorDemo {map} step="border" build="running" progress />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>

<!-- A part selected with a corner selected: its corners are handles to drag, the middles of its edges insert a corner, and the panel lists the corners as the keyboard and screen reader alternative. -->
<Story name="BorderCorners">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <MapEditorDemo {map} step="border" selectedPart="part-drawn" selectedVertex={2} />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>

<!-- Drawing an area: four corners placed, the first larger because a press on it closes the area. Undo corner, Cancel and Finish are in the panel. -->
<Story name="BorderDrawing">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <MapEditorDemo {map} step="border" drawing />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>

<!-- A boundary search: results with their kind and area, each to add or to cut out. The focused one is previewed on the map in dashed blue. -->
<Story name="BorderSearch">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <MapEditorDemo {map} step="border" search="done" />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>

<!-- The transit step: the systems found, lines with their colours and modes. One line is lit: its stations are ringed in its colour. -->
<Story name="Transit">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <MapEditorDemo {map} step="transit" highlighted={1} />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>

<!-- The stations step: the list with its filter and the draft's stations on the map, excluded ones hollow, the two that share a name ringed amber. -->
<Story name="Stations">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <MapEditorDemo {map} step="stations" />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>

<!-- A station selected: rename it (with its length as players count it), take it out with a reason, or merge the duplicates found near it. -->
<Story name="StationSelected">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <MapEditorDemo {map} step="stations" station={8} />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>

<!-- The review step after a build: the checks (warnings with a checkbox each, notes) and the changelog. -->
<Story name="Review">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <MapEditorDemo {map} step="review" build="succeeded" />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>

<!-- Another session holds the draft: it is read-only here, Undo and Redo are off, and Take over is offered. -->
<Story name="ReadOnly">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <MapEditorDemo {map} step="stations" saveState="readOnly" />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>

<!-- The draft changed on the server: the bar says so and the stage offers to load it again. -->
<Story name="Conflict">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <MapEditorDemo {map} step="border" saveState="conflict" />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>

<!-- Offline: edits wait on this device and the bar says so. -->
<Story name="Offline">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <MapEditorDemo {map} step="transit" saveState="offline" />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>
