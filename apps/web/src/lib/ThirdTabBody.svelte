<!--
  The body of the third tab (controller, 03 §1.1): Hand for the hider team,
  Questions for the seekers, Next run between runs. A route the viewer's role
  has no tab for answers like a route that does not exist, so the URL tells
  nothing (03 §1.4).
-->
<script lang="ts">
  import { goto } from "$app/navigation";
  import { getGameRuntime } from "./game-runtime.ts";
  import QuestionsTab from "./QuestionsTab.svelte";
  import { ref } from "./screens.ts";
  import ErrorFrame from "../views/ErrorFrame.svelte";
  import ScreenFrame from "../views/ScreenFrame.svelte";
  import TabNote from "../views/TabNote.svelte";

  interface Props {
    tab: "hand" | "questions" | "nextRun";
  }

  const { tab }: Props = $props();

  const runtime = getGameRuntime();
  const ready = $derived(
    runtime.snapshot.kind === "ready" ? runtime.snapshot : undefined,
  );
  const role = $derived(ready?.model.role);
  const run = $derived(ready?.model.run);
  const allowed = $derived(
    tab === "hand"
      ? role === "hider"
      : tab === "questions"
      ? role !== "hider"
      : true,
  );
</script>

{#if ready === undefined}
  <!-- The shell shows the loading or failed frame. -->
{:else if !allowed}
  <ErrorFrame
    title={ref("error.web.notFound.title")}
    body={ref("error.web.notFound.body")}
    exitLabel={ref("common.action.goToGames")}
    onExit={() => void goto("/")}
  />
{:else if tab === "hand" && run?.phase !== "seeking"}
  <TabNote body={ref("game.hand.emptyBeforeDraw")} />
{:else if tab === "questions" && run?.phase === "hiding_period"}
  <TabNote body={ref("game.questions.hiding")} />
{:else if tab === "questions" && run?.stationOpen === true}
  <TabNote body={ref("game.questions.confirming")} />
{:else if tab === "questions"}
  <QuestionsTab />
{:else}
  <!-- TODO(SCR-12): the hand. TODO(SCR-07b): next run. -->
  <ScreenFrame body={ref("common.placeholder.body")} />
{/if}
