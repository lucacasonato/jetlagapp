<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import DraftStatus from "./DraftStatus.svelte";
  import EditorPanelFrame from "./EditorPanelFrame.svelte";
  import EditorPanelRow from "./EditorPanelRow.svelte";
  import { storyReport, storyStations } from "../storydata-editor.ts";

  const { Story } = defineMeta({
    title: "Map/DraftStatus",
    component: DraftStatus,
    parameters: { status: "beta" },
  });

  const NOTE = "Added the ferry quay and merged the two Casino stops.";
</script>

<!-- Never built: build to check the draft. Publish says why it cannot go. -->
<Story name="NotBuilt">
  {#snippet template()}
    <EditorPanelFrame>
      {#snippet content(_, note)}
        <DraftStatus build={{ state: "none" }} onBuild={() => note("build")} />
      {/snippet}
    </EditorPanelFrame>
  {/snippet}
</Story>

<!-- A build at its fourth step. -->
<Story name="Building">
  {#snippet template()}
    <EditorPanelFrame>
      {#snippet content()}
        <DraftStatus build={{ state: "running", step: "layers" }} />
      {/snippet}
    </EditorPanelFrame>
  {/snippet}
</Story>

<!-- A failed build and a build the draft has moved on from. -->
<Story name="FailedAndStale">
  {#snippet template()}
    <EditorPanelRow>
      <EditorPanelFrame>
        {#snippet content()}
          <DraftStatus build={{ state: "failed", failure: "source.unavailable" }} />
        {/snippet}
      </EditorPanelFrame>
      <EditorPanelFrame>
        {#snippet content(map)}
          <DraftStatus build={{ state: "stale" }} entries={storyReport(storyStations(map))} />
        {/snippet}
      </EditorPanelFrame>
    </EditorPanelRow>
  {/snippet}
</Story>

<!-- An error blocks publishing; it has a fix and a link to the map. -->
<Story name="Errors">
  {#snippet template()}
    <EditorPanelFrame>
      {#snippet content(map, note)}
        <DraftStatus
          build={{ state: "succeeded" }}
          entries={storyReport(storyStations(map), true)}
          changelog={NOTE}
          onShow={(i) => note(`show ${i}`)}
          onFix={(i) => note(`fix ${i}`)}
        />
      {/snippet}
    </EditorPanelFrame>
  {/snippet}
</Story>

<!-- Warnings to acknowledge, one done. -->
<Story name="Warnings">
  {#snippet template()}
    <EditorPanelFrame>
      {#snippet content(map, note)}
        <DraftStatus
          build={{ state: "succeeded" }}
          entries={storyReport(storyStations(map))}
          acknowledged={new Set([1])}
          onAcknowledge={(i, on) => note(`ack ${i} ${on}`)}
          onShow={(i) => note(`show ${i}`)}
        />
      {/snippet}
    </EditorPanelFrame>
  {/snippet}
</Story>

<!-- Ready: warnings acknowledged and a changelog note. Then publishing and published. -->
<Story name="Publish">
  {#snippet template()}
    <EditorPanelRow>
      <EditorPanelFrame>
        {#snippet content(map, note)}
          <DraftStatus
            build={{ state: "succeeded" }}
            entries={storyReport(storyStations(map))}
            acknowledged={new Set([0, 1])}
            changelog={NOTE}
            onPublish={() => note("publish")}
          />
        {/snippet}
      </EditorPanelFrame>
      <EditorPanelFrame>
        {#snippet content()}
          <DraftStatus build={{ state: "succeeded" }} changelog={NOTE} publishState="publishing" />
        {/snippet}
      </EditorPanelFrame>
      <EditorPanelFrame>
        {#snippet content()}
          <DraftStatus build={{ state: "succeeded" }} publishState="published" publishedVersion={5} />
        {/snippet}
      </EditorPanelFrame>
    </EditorPanelRow>
  {/snippet}
</Story>
