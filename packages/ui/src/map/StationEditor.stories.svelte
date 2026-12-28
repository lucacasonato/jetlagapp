<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import StationEditor from "./StationEditor.svelte";
  import EditorPanelFrame from "./EditorPanelFrame.svelte";
  import EditorPanelRow from "./EditorPanelRow.svelte";
  import { storyDuplicates, storyStations } from "../storydata-editor.ts";

  const { Story } = defineMeta({
    title: "Map/StationEditor",
    component: StationEditor,
    parameters: { status: "beta" },
  });
</script>

<!-- The draft's stations, with search and the filter; two share a name and carry a warning. -->
<Story name="List">
  {#snippet template()}
    <EditorPanelFrame>
      {#snippet content(map, note)}
        <StationEditor
          stations={storyStations(map)}
          onSelect={(id) => note(`select ${id ?? ""}`)}
          onStartPlacing={() => note("place")}
        />
      {/snippet}
    </EditorPanelFrame>
  {/snippet}
</Story>

<!-- Only the stations with an issue. -->
<Story name="Issues">
  {#snippet template()}
    <EditorPanelFrame>
      {#snippet content(map)}
        <StationEditor stations={storyStations(map)} filter="issues" />
      {/snippet}
    </EditorPanelFrame>
  {/snippet}
</Story>

<!-- A selected station with a duplicate warning: rename, include and the duplicates to merge, one picked. -->
<Story name="Selected">
  {#snippet template()}
    <EditorPanelFrame>
      {#snippet content(map, note)}
        {const stations = $derived(storyStations(map))}
        {const dups = $derived(storyDuplicates(stations, stations[8]!.id))}
        <StationEditor
          {stations}
          selected={stations[8]!.id}
          duplicates={dups}
          picked={new Set(dups.slice(0, 1).map((d) => d.id))}
          onRename={(id, name) => note(`rename ${id} ${name}`)}
          onInclude={(id, on, reason) => note(`include ${id} ${on} ${reason ?? ""}`)}
          onMerge={(into, ids) => note(`merge ${into} ${ids.join(",")}`)}
        />
      {/snippet}
    </EditorPanelFrame>
  {/snippet}
</Story>

<!-- An excluded station: its reason. -->
<Story name="Excluded">
  {#snippet template()}
    <EditorPanelFrame>
      {#snippet content(map)}
        {const stations = $derived(storyStations(map))}
        <StationEditor {stations} selected={stations[17]!.id} />
      {/snippet}
    </EditorPanelFrame>
  {/snippet}
</Story>

<!-- Adding a station: first a press on the map, then its name and modes. -->
<Story name="Adding">
  {#snippet template()}
    <EditorPanelRow>
      <EditorPanelFrame>
        {#snippet content(map)}
          <StationEditor stations={storyStations(map)} placing />
        {/snippet}
      </EditorPanelFrame>
      <EditorPanelFrame>
        {#snippet content(map, note)}
          <StationEditor
            stations={storyStations(map)}
            placing
            placed={[7.42, 43.73]}
            onAdd={(s) => note(`add ${s.name} ${s.modes.join(",")}`)}
          />
        {/snippet}
      </EditorPanelFrame>
    </EditorPanelRow>
  {/snippet}
</Story>
