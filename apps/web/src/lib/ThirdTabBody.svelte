<!--
  The body of the third tab (controller, 03 §1.1): Hand for the hider team,
  Questions for the seekers, Next run between runs. A route the viewer's role
  has no tab for answers like a route that does not exist, so the URL tells
  nothing (03 §1.4).
-->
<script lang="ts">
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import { getGameRuntime } from "./game-runtime.ts";
  import HandTab from "./HandTab.svelte";
  import QuestionsTab from "./QuestionsTab.svelte";
  import { fill, ref } from "./screens.ts";
  import ErrorFrame from "../views/ErrorFrame.svelte";
  import NextRunPanel from "../views/NextRunPanel.svelte";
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

  // The planning break is over once the hiding period has started: the run
  // lives in the Game tab then.
  $effect(() => {
    if (tab === "nextRun" && run !== undefined && run.phase !== "planning") {
      void goto(fill("/games/:gameId/score", page.params));
    }
  });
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
{:else if tab === "nextRun"}
  {#if ready.nextRun === undefined}
    <TabNote body={ref("game.nextRun.over")} />
  {:else}
    <NextRunPanel
      role={ready.model.role}
      next={ready.nextRun}
      starting={ready.starting}
      onStart={() => void runtime.controller.startHiding()}
    />
  {/if}
{:else if tab === "hand" && run?.phase !== "seeking"}
  <TabNote body={ref("game.hand.emptyBeforeDraw")} />
{:else if tab === "hand"}
  <HandTab />
{:else if tab === "questions" && run?.phase === "hiding_period"}
  <TabNote body={ref("game.questions.hiding")} />
{:else if tab === "questions" && run?.stationOpen === true}
  <TabNote body={ref("game.questions.confirming")} />
{:else if tab === "questions"}
  <QuestionsTab />
{:else}
  <ScreenFrame body={ref("common.placeholder.body")} />
{/if}
