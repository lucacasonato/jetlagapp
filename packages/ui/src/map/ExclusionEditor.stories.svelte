<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import ExclusionEditor from "./ExclusionEditor.svelte";
  import EditorPanelFrame from "./EditorPanelFrame.svelte";
  import { storyZones } from "../storydata-editor.ts";

  const { Story } = defineMeta({
    title: "Map/ExclusionEditor",
    component: ExclusionEditor,
    parameters: { status: "beta" },
  });
</script>

<!-- Two zones, one with a label, and the rule about safety. -->
<Story name="Default">
  {#snippet template()}
    <EditorPanelFrame>
      {#snippet content(map, note)}
        <ExclusionEditor
          zones={storyZones(map)}
          onDraw={() => note("draw")}
          onSelect={(id) => note(`select ${id}`)}
          onDelete={(id) => note(`delete ${id}`)}
        />
      {/snippet}
    </EditorPanelFrame>
  {/snippet}
</Story>

<!-- A zone selected: its label can be changed. -->
<Story name="Selected">
  {#snippet template()}
    <EditorPanelFrame>
      {#snippet content(map, note)}
        <ExclusionEditor
          zones={storyZones(map)}
          selected="zone-works"
          onSelect={(id) => note(`select ${id}`)}
          onLabel={(id, label) => note(`label ${id} ${label}`)}
        />
      {/snippet}
    </EditorPanelFrame>
  {/snippet}
</Story>

<!-- Drawing a zone, two corners placed: Finish waits for a third. -->
<Story name="Drawing">
  {#snippet template()}
    <EditorPanelFrame>
      {#snippet content(map, note)}
        <ExclusionEditor
          zones={storyZones(map)}
          drawing={{ corners: 2 }}
          onUndoCorner={() => note("undo corner")}
          onCancelDrawing={() => note("cancel")}
        />
      {/snippet}
    </EditorPanelFrame>
  {/snippet}
</Story>

<!-- No zones yet. -->
<Story name="Empty">
  {#snippet template()}
    <EditorPanelFrame>
      {#snippet content(_map, note)}
        <ExclusionEditor zones={[]} onDraw={() => note("draw")} />
      {/snippet}
    </EditorPanelFrame>
  {/snippet}
</Story>
