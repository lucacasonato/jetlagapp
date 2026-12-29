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

  const empty = (category: string) => ({
    code: "CATEGORY_EMPTY",
    severity: "warning" as const,
    params: { category },
    featureRefs: [],
  });
  const GROUPED = [
    empty("museum"),
    { code: "STALE_SOURCE", severity: "warning" as const, params: {}, featureRefs: [] },
    empty("zoo"),
    empty("golf_course"),
  ];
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

<!-- Waiting for a builder: the server has the build, no step has started yet. -->
<Story name="Queued">
  {#snippet template()}
    <EditorPanelFrame>
      {#snippet content()}
        <DraftStatus build={{ state: "queued" }} />
      {/snippet}
    </EditorPanelFrame>
  {/snippet}
</Story>

<!-- The build failed (Turin on staging: the region was too large): why, from the server, and Try again. Nothing reads as built, and Publish says the build failed. -->
<Story name="Failed">
  {#snippet template()}
    <EditorPanelFrame>
      {#snippet content(_, note)}
        <DraftStatus build={{ state: "failed", failure: "map.too_large" }} onBuild={() => note("build")} />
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

<!-- Checks of one kind: one card names what each is about, with one checkbox for all of them. -->
<Story name="Grouped">
  {#snippet template()}
    <EditorPanelFrame>
      {#snippet content(_map, note)}
        <DraftStatus
          build={{ state: "succeeded" }}
          entries={GROUPED}
          acknowledged={new Set()}
          subjectOf={(e) =>
            typeof e.params["category"] === "string" ? { key: `maps.editor.layerName.${e.params["category"]}` } : undefined}
          onAcknowledge={(i, on) => note(`ack ${i} ${on}`)}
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
