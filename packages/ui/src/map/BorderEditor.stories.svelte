<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import BorderEditor from "./BorderEditor.svelte";
  import EditorPanelFrame from "./EditorPanelFrame.svelte";
  import EditorPanelRow from "./EditorPanelRow.svelte";
  import { storyBoundaries, storyParts } from "../storydata-editor.ts";

  const { Story } = defineMeta({
    title: "Map/BorderEditor",
    component: BorderEditor,
    parameters: { status: "beta" },
  });

  const M2 = [250_000_000, 2_500_000_000] as const;
</script>

<!-- The border's parts (an imported country, a drawn area, a cut-out), its area against the size's range, and the tools. -->
<Story name="Default">
  {#snippet template()}
    <EditorPanelFrame>
      {#snippet content(map, note)}
        <BorderEditor
          parts={storyParts(map)}
          recommendedM2={M2}
          onDraw={(m) => note(`draw ${m}`)}
          onSelectPart={(id) => note(`select ${id}`)}
          onSetMode={(id, m) => note(`mode ${id} ${m}`)}
          onDeletePart={(id) => note(`delete ${id}`)}
          onSearch={(q) => note(`search ${q}`)}
        />
      {/snippet}
    </EditorPanelFrame>
  {/snippet}
</Story>

<!-- A part selected with its corners listed: the list alternative to the handles, with insert and remove for each corner. -->
<Story name="Corners">
  {#snippet template()}
    <EditorPanelFrame>
      {#snippet content(map, note)}
        <BorderEditor
          parts={storyParts(map)}
          selectedPart="part-cut"
          selectedVertex={1}
          onSelectVertex={(i) => note(`corner ${i}`)}
          onInsertVertex={(id, i) => note(`insert ${id} ${i}`)}
          onRemoveVertex={(id, i) => note(`remove ${id} ${i}`)}
        />
      {/snippet}
    </EditorPanelFrame>
  {/snippet}
</Story>

<!-- Cutting out an area, two corners placed: Finish waits for a third. -->
<Story name="Drawing">
  {#snippet template()}
    <EditorPanelFrame>
      {#snippet content(map)}
        <BorderEditor parts={storyParts(map)} drawing={{ mode: "subtract", corners: 2 }} />
      {/snippet}
    </EditorPanelFrame>
  {/snippet}
</Story>

<!-- Search results, one previewed on the map. -->
<Story name="SearchResults">
  {#snippet template()}
    <EditorPanelFrame>
      {#snippet content(map, note)}
        <BorderEditor
          parts={[]}
          query="Monaco"
          searchState="done"
          results={storyBoundaries(map)}
          previewed="osm:r5986438"
          onImport={(id, m) => note(`import ${id} ${m}`)}
        />
      {/snippet}
    </EditorPanelFrame>
  {/snippet}
</Story>

<!-- Searching, nothing found, and a failed search. -->
<Story name="SearchStates">
  {#snippet template()}
    <EditorPanelRow>
      <EditorPanelFrame>
        {#snippet content()}
          <BorderEditor parts={[]} query="Monaco" searchState="searching" />
        {/snippet}
      </EditorPanelFrame>
      <EditorPanelFrame>
        {#snippet content()}
          <BorderEditor parts={[]} query="Atlantis" searchState="done" results={[]} />
        {/snippet}
      </EditorPanelFrame>
      <EditorPanelFrame>
        {#snippet content()}
          <BorderEditor parts={[]} query="Monaco" searchState="error" />
        {/snippet}
      </EditorPanelFrame>
    </EditorPanelRow>
  {/snippet}
</Story>
