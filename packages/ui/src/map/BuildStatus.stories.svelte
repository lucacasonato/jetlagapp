<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import BuildStatus from "./BuildStatus.svelte";
  import EditorPanelFrame from "./EditorPanelFrame.svelte";

  const { Story } = defineMeta({
    title: "Map/BuildStatus",
    component: BuildStatus,
    parameters: { status: "beta" },
  });

  const FINISHED = Temporal.Instant.from("2026-12-29T14:02:00Z");
</script>

<!-- Every state of the bar's build status: not built, waiting, building (step 3 of 8), failed (Show why), built before the draft changed, built at a time. A press opens the details. -->
<Story name="States">
  {#snippet template()}
    <EditorPanelFrame>
      {#snippet content(_, note)}
        <div>
          <div><BuildStatus build={{ state: "none" }} onOpen={() => note("open none")} /></div>
          <div><BuildStatus build={{ state: "queued" }} onOpen={() => note("open queued")} /></div>
          <div><BuildStatus build={{ state: "running", step: "clip" }} onOpen={() => note("open running")} /></div>
          <div><BuildStatus build={{ state: "failed", failure: "map.too_large" }} onOpen={() => note("open failed")} /></div>
          <div><BuildStatus build={{ state: "stale" }} onOpen={() => note("open stale")} /></div>
          <div><BuildStatus build={{ state: "succeeded" }} finishedAt={FINISHED} onOpen={() => note("open succeeded")} /></div>
        </div>
      {/snippet}
    </EditorPanelFrame>
  {/snippet}
</Story>
