<!--
  The result of one run (controller, 03 §5.12): picks the run from the route
  and shows its summary. "Next run" goes to the planning break, or to the
  standings once the game is over.
-->
<script lang="ts">
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import { fill, ref } from "./screens.ts";
  import { getGameRuntime } from "./game-runtime.ts";
  import RunSummaryPanel from "../views/RunSummaryPanel.svelte";
  import TabNote from "../views/TabNote.svelte";

  const runtime = getGameRuntime();

  const ready = $derived(
    runtime.snapshot.kind === "ready" ? runtime.snapshot : undefined,
  );
  const runId = $derived(page.params["runId"] ?? "");
  const summary = $derived(ready?.summaries.find((s) => s.id === runId));
  const events = $derived(
    ready === undefined ? [] : runtime.controller.timeline(runId),
  );
  const over = $derived(ready?.over !== undefined);
  const celebrate = $derived(page.url.searchParams.has("celebrate"));

  function next(): void {
    void goto(fill(
      over ? "/games/:gameId/score" : "/games/:gameId/next-run",
      page.params,
    ));
  }
</script>

{#if ready === undefined}
  <!-- The shell shows the loading or failed frame. -->
{:else if summary === undefined}
  <TabNote body={ref("game.run.notScored")} />
{:else}
  <RunSummaryPanel
    {summary}
    {events}
    {celebrate}
    {over}
    onContinue={next}
  />
{/if}
