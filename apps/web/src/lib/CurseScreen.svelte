<!--
  The page of one curse (controller, 03 §2.9.7, G15): follows the curses of the
  open game and hands one to the view. The seekers clear it here, the hider
  reviews a claim here. A curse that is not in this viewer's run answers like a
  route that does not exist (03 §1.4).
-->
<script lang="ts">
  import { goto } from "$app/navigation";
  import { onMount } from "svelte";
  import { getAppContext } from "./context.ts";
  import { curseActions, curseDetail } from "./curse-actions.ts";
  import { getGameRuntime } from "./game-runtime.ts";
  import { ref } from "./screens.ts";
  import CurseDetailView from "../views/CurseDetailView.svelte";
  import ErrorFrame from "../views/ErrorFrame.svelte";
  import GameStateFrame from "../views/GameStateFrame.svelte";

  interface Props {
    curseId: string;
  }

  const { curseId }: Props = $props();

  const { app } = getAppContext();
  const runtime = getGameRuntime();

  // The pictures arrive as the media service loads their addresses.
  let pictures = $state(0);
  onMount(() => app.media.onChange(() => pictures++));

  const ready = $derived(
    runtime.snapshot.kind === "ready" ? runtime.snapshot : undefined,
  );
  const curse = $derived(runtime.curses?.byId.get(curseId));
  const detail = $derived.by(() => {
    void pictures;
    return ready === undefined || curse === undefined
      ? undefined
      : curseDetail(runtime, ready, curse, app.media);
  });
</script>

{#if ready === undefined}
  <GameStateFrame state="loading" />
{:else if detail === undefined}
  <ErrorFrame
    title={ref("error.web.notFound.title")}
    body={ref("error.web.notFound.body")}
    exitLabel={ref("common.action.goToGames")}
    onExit={() => void goto("/")}
  />
{:else}
  <CurseDetailView {detail} actions={curseActions(runtime, curseId)} />
{/if}
