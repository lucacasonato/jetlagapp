<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import MapVersionList from "./MapVersionList.svelte";
  import EditorPanelFrame from "./EditorPanelFrame.svelte";
  import { storyVersions } from "../storydata-editor.ts";

  const { Story } = defineMeta({
    title: "Map/MapVersionList",
    component: MapVersionList,
    parameters: { status: "beta" },
  });
</script>

<!-- The owner's view: the current version, one marked wrong, one replaced. Mark as wrong asks first. -->
<Story name="Owner">
  {#snippet template()}
    <EditorPanelFrame>
      {#snippet content(_map, note)}
        <MapVersionList
          versions={storyVersions()}
          owner
          onRules={(n) => note(`rules ${n}`)}
          onDeprecate={(id) => note(`deprecate ${id}`)}
        />
      {/snippet}
    </EditorPanelFrame>
  {/snippet}
</Story>

<!-- Someone else's map: only the rules pages. -->
<Story name="Viewer">
  {#snippet template()}
    <EditorPanelFrame>
      {#snippet content(_map, note)}
        <MapVersionList versions={storyVersions()} onRules={(n) => note(`rules ${n}`)} />
      {/snippet}
    </EditorPanelFrame>
  {/snippet}
</Story>

<!-- Nothing published. -->
<Story name="None">
  {#snippet template()}
    <EditorPanelFrame>
      {#snippet content()}
        <MapVersionList versions={[]} owner />
      {/snippet}
    </EditorPanelFrame>
  {/snippet}
</Story>
