<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import ValidationList from "./ValidationList.svelte";
  import EditorPanelFrame from "./EditorPanelFrame.svelte";
  import { storyReport, storyStations } from "../storydata-editor.ts";

  const { Story } = defineMeta({
    title: "Map/ValidationList",
    component: ValidationList,
    parameters: { status: "beta" },
  });
</script>

<!-- One entry of each severity, errors first. The second warning is shown on the map. -->
<Story name="Default">
  {#snippet template()}
    <EditorPanelFrame>
      {#snippet content(map, note)}
        <ValidationList
          entries={storyReport(storyStations(map), true)}
          shown={1}
          onShow={(i) => note(`show ${i}`)}
          onFix={(i) => note(`fix ${i}`)}
        />
      {/snippet}
    </EditorPanelFrame>
  {/snippet}
</Story>

<!-- Nothing found. -->
<Story name="Clean">
  {#snippet template()}
    <EditorPanelFrame>
      {#snippet content()}
        <ValidationList entries={[]} />
      {/snippet}
    </EditorPanelFrame>
  {/snippet}
</Story>
